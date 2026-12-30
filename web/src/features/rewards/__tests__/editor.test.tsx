/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { CampaignEditor } from '../components/CampaignEditor'
import type { Campaign } from '../types'

const draw: Campaign = {
  id: 7,
  version: 2,
  kind: 'draw',
  title: 'Winter',
  enabled: true,
  start_at: 1,
  end_at: 4102444800,
  cost: 25,
  draw_limit: 1,
  threshold: 0,
  fixed: 0,
  rate_bps: 0,
  prizes: [
    { name: 'Gold', quota: 100, bps: 125 },
    { name: 'Silver', quota: 10, bps: 700 },
  ],
}

function openEditor(campaign?: Campaign, now = 10) {
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CampaignEditor
        campaign={campaign}
        now={now}
        onClose={vi.fn()}
        onRefresh={vi.fn()}
      />
    </QueryClientProvider>
  )
  return user
}

it('does not clear the payout cap when an incomplete number is typed', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })
  const user = openEditor({
    ...draw,
    kind: 'rebate',
    start_at: 100,
    cost: 0,
    threshold: 500000,
    fixed: 250000,
    prizes: [],
    rebate_cap: 100000,
  })
  const cap = screen.getByLabelText(/Rebate cap per user/)
  await user.clear(cap)
  await user.type(cap, '1e')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(cap).toHaveAttribute('aria-invalid', 'true'))
  expect(put).not.toHaveBeenCalled()
})

const activeRebate: Campaign = {
  ...draw,
  kind: 'rebate',
  cost: 0,
  draw_limit: 0,
  prizes: [],
  threshold: 500000,
  fixed: 250000,
}

it.each(['pause', 'rename'])(
  'can %s an active rebate without changing large allowed or excluded IDs',
  async (action) => {
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: [] },
    })
    const campaign = {
      ...activeRebate,
      allow_users: [2147483648],
      deny_users: [Number.MAX_SAFE_INTEGER],
    }
    const user = openEditor(campaign)
    if (action === 'pause') {
      await user.click(screen.getByRole('switch', { name: 'Enabled' }))
    } else {
      await user.type(screen.getByLabelText('Title'), ' sale')
    }
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/api/rewards/admin/7', {
        ...campaign,
        ...(action === 'pause' ? { enabled: false } : { title: 'Winter sale' }),
      })
    )
  }
)

it('can rename a running rebate spanning the fall-back hour without changing its dates', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })
  const campaign = {
    ...activeRebate,
    // Both instants display as 01:30 on Nov 1 in New York.
    start_at: 1793511000,
    end_at: 1793514600,
  }
  const user = openEditor(campaign, 1793511900)
  await user.type(screen.getByLabelText('Title'), ' sale')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/rewards/admin/7',
      expect.objectContaining({
        title: 'Winter sale',
        start_at: campaign.start_at,
        end_at: campaign.end_at,
      })
    )
  )
})

it('can pause an ended fractional rebate after switching to tokens without relabeling its amounts', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const campaign: Campaign = {
    ...draw,
    kind: 'rebate',
    cost: 0,
    draw_limit: 0,
    end_at: 9,
    threshold: 10000000,
    fixed: 250000,
    rebate_cap: 1,
    spend_groups: ['old'],
    prizes: [],
  }
  const user = openEditor(campaign)
  expect(screen.getByLabelText(/Fixed amount.*USD/)).toHaveDisplayValue('0.5')
  await user.click(screen.getByRole('switch', { name: 'Enabled' }))
  try {
    act(() =>
      useSystemConfigStore.getState().setConfig({
        currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'TOKENS' },
      })
    )
    expect
      .soft(screen.queryByText('Effective amount: 20'))
      .not.toBeInTheDocument()
    expect.soft(screen.queryByDisplayValue('0.5')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/api/rewards/admin/7', {
        ...campaign,
        enabled: false,
      })
    )
  } finally {
    act(() =>
      useSystemConfigStore
        .getState()
        .setConfig({ currency: DEFAULT_CURRENCY_CONFIG })
    )
  }
})

it.each(['draw', 'rebate'] as const)(
  'blocks saving a %s if the wallet exchange rate changes during editing',
  async (kind) => {
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: [] },
    })
    const user = openEditor(
      kind === 'draw'
        ? { ...draw, draw_threshold: 500000 }
        : {
            ...draw,
            kind: 'rebate',
            start_at: 1,
            cost: 0,
            threshold: 500000,
            fixed: 250000,
            prizes: [],
          }
    )
    try {
      act(() =>
        useSystemConfigStore.getState().setConfig({
          currency: { ...DEFAULT_CURRENCY_CONFIG, quotaPerUnit: 1000000 },
        })
      )
      const save = screen.getByRole('button', { name: 'Save' })
      await user.click(save)
      expect(save).toBeDisabled()
      expect(put).not.toHaveBeenCalled()
    } finally {
      act(() =>
        useSystemConfigStore
          .getState()
          .setConfig({ currency: DEFAULT_CURRENCY_CONFIG })
      )
    }
  }
)

it('does not reinterpret gift quota as a wallet rebate after changing types', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })
  const user = openEditor()
  const kind = screen.getByLabelText('Type')
  await user.selectOptions(kind, 'gift')
  await user.type(screen.getByLabelText('Gift amount'), '20')
  await user.selectOptions(kind, 'rebate')
  expect(screen.getByLabelText(/Fixed amount/)).toHaveDisplayValue('')
})
it('previews the adjusted total across prizes and saves only the configured user on a legacy draw', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = openEditor(draw)
  expect(screen.queryByLabelText('User ID')).not.toBeInTheDocument()
  const add = screen.getByRole('button', { name: 'Add adjustment' })
  add.focus()
  await user.keyboard('{Enter}')
  await user.type(screen.getByLabelText('User ID'), '42')
  const delta = screen.getByLabelText('Change (percentage points)')
  await user.type(delta, '+0.01')
  expect(screen.getByText('Win rate: 8.26%')).toBeVisible()
  await user.clear(delta)
  await user.type(delta, '-8.25')
  expect(screen.getByText('Win rate: 0%')).toBeVisible()
  const silver = screen.getAllByLabelText('Probability (%)')[1]
  await user.clear(silver)
  await user.type(silver, '8')
  expect(screen.getByText('Win rate: 1%')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/rewards/admin/7',
      expect.objectContaining({
        draw_adjustments: [{ user_id: 42, delta_bps: -825 }],
        prizes: [draw.prizes[0], { ...draw.prizes[1], bps: 800 }],
      })
    )
  )
})

it('hides the adjusted rate when a prize is incomplete or the base total exceeds 100%', async () => {
  const user = openEditor({
    ...draw,
    draw_adjustments: [{ user_id: 42, delta_bps: -100 }],
  })
  const silver = screen.getAllByLabelText('Probability (%)')[1]
  expect(screen.getByText('Win rate: 7.25%')).toBeVisible()
  await user.clear(silver)
  expect(screen.queryByText(/Win rate:/)).not.toBeInTheDocument()
  await user.type(silver, '99')
  expect(screen.queryByText(/Win rate:/)).not.toBeInTheDocument()
})

it('removes saved adjustments without changing the remaining user and clears the last one', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = openEditor({
    ...draw,
    draw_adjustments: [
      { user_id: 12, delta_bps: 1 },
      { user_id: 42, delta_bps: -25 },
    ],
  })
  const group = within(screen.getByRole('group', { name: 'Win rate by user' }))
  await user.click(group.getAllByRole('button', { name: 'Remove' })[0])
  expect(group.getByLabelText('User ID')).toHaveDisplayValue('42')
  expect(group.getByText('Win rate: 8%')).toBeVisible()
  await user.click(group.getByRole('button', { name: 'Remove' }))
  expect(group.queryByLabelText('User ID')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect(put.mock.calls[0][1]).not.toHaveProperty('draw_adjustments')
})

it('disables adding adjustments when 100 users are configured', () => {
  openEditor({
    ...draw,
    draw_adjustments: Array.from({ length: 100 }, (_, i) => ({
      user_id: i + 1,
      delta_bps: 1,
    })),
  })
  expect(screen.getByRole('button', { name: 'Add adjustment' })).toBeDisabled()
})

it('hides draw adjustments for gifts and blocks invalid changes before creating a draw', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  const user = openEditor()
  await user.type(screen.getByLabelText('Title'), 'Winter')
  await user.type(screen.getByLabelText('Prize name'), 'Gold')
  await user.type(screen.getByLabelText('Quota'), '50')
  await user.type(screen.getByLabelText('Probability (%)'), '20')
  await user.click(screen.getByRole('button', { name: 'Add adjustment' }))
  await user.type(screen.getByLabelText('User ID'), '42')
  await user.type(screen.getByLabelText('Change (percentage points)'), '80.01')
  await user.selectOptions(screen.getByLabelText('Type'), 'gift')
  expect(screen.queryByLabelText('User ID')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Add adjustment' })
  ).not.toBeInTheDocument()
  await user.selectOptions(screen.getByLabelText('Type'), 'draw')
  const delta = screen.getByLabelText('Change (percentage points)')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(delta).toHaveAttribute('aria-invalid', 'true'))
  expect(post).not.toHaveBeenCalled()
  await user.clear(delta)
  await user.type(delta, '80')
  expect(screen.getByText('Win rate: 100%')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/rewards/admin',
      expect.objectContaining({
        draw_adjustments: [{ user_id: 42, delta_bps: 8000 }],
      })
    )
  )
})

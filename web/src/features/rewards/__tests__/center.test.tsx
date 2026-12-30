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
import { act, render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { RewardsCenter } from '..'
import { getRewards, getWalletRebates } from '../api'

const draw = {
  id: 1,
  version: 4,
  title: 'December',
  kind: 'draw',
  enabled: true,
  start_at: 1,
  end_at: 4102444800,
  used: 0,
  draw_limit: 2,
  cost: 0,
  prizes: [{ name: 'Gold', quota: 100, bps: 125 }],
}

afterEach(() => {
  useAuthStore.getState().auth.setUser(null)
  useSystemConfigStore
    .getState()
    .setConfig({ currency: DEFAULT_CURRENCY_CONFIG })
})
async function openCenter(campaigns: unknown[], history: unknown[] = []) {
  const user = userEvent.setup()
  const refresh = vi.fn()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { campaigns, history } },
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <RewardsCenter onRefresh={refresh} />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('button', { name: 'Rewards center' }))
  return { user, get, refresh, client }
}

it('shows personal remaining attempts and prizes without public odds or social data', async () => {
  const { get } = await openCenter([draw, { ...draw, id: 2, title: 'January' }])
  const card = within(await screen.findByRole('article', { name: 'December' }))
  expect(get).toHaveBeenCalledWith('/api/rewards/self', {
    disableDuplicate: true,
  })
  expect(card.queryByText(/%/)).not.toBeInTheDocument()
  expect(card.getByRole('button', { name: 'Free draw' })).toBeEnabled()
  expect(card.getByText('Draws left: 2 / 2')).toBeVisible()
  expect(card.getByText('Gold')).toBeVisible()
  expect(card.getByText('A prize is not guaranteed.')).toBeVisible()
  expect(card.queryByText(/may vary by account/)).not.toBeInTheDocument()
  expect(card.queryByText('Recent draws')).not.toBeInTheDocument()
  expect(screen.queryByRole('tab', { name: 'Manage' })).not.toBeInTheDocument()
})

it('blocks disabled, upcoming, ended and exhausted draws', async () => {
  await openCenter(
    [
      { enabled: false },
      { start_at: 4102444799 },
      { end_at: 2 },
      { used: 2 },
    ].map((fields, i) => ({ ...draw, id: i, ...fields }))
  )
  await screen.findAllByRole('article')
  expect(
    screen
      .queryAllByRole('button', { name: 'Free draw' })
      .some((el) => !el.hasAttribute('disabled'))
  ).toBe(false)
})
it('keeps the same request ID after network failure and refreshes only on success', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValue({
      data: { success: true, data: { ...draw, prize: 'Gold', reward: 100 } },
    })
  const { user, get, refresh } = await openCenter([draw])
  const button = await screen.findByRole('button', { name: 'Free draw' })
  await user.click(button)
  expect(await screen.findByRole('alert')).toHaveTextContent('Offline')
  expect(refresh).not.toHaveBeenCalled()
  await user.click(button)
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(post).toHaveBeenCalledWith('/api/rewards/1/draw', {
    version: 4,
    expected_cost: 0,
    request_id: expect.stringMatching(/^[a-f0-9-]{36}$/i),
  })
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0])
  expect(get).toHaveBeenCalledTimes(2)
  expect(await screen.findByRole('status')).toHaveTextContent('Gold')
})

it('requires explicit consent to the exact wallet debit before a paid random draw', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { prize: '', reward: 0 } },
  })
  const { user } = await openCenter([
    {
      ...draw,
      cost: 2500,
      prizes: [
        { name: 'Silver', quota: 80 },
        { name: 'Bronze', quota: 60 },
      ],
    },
  ])
  const card = within(await screen.findByRole('article'))
  expect(card.getByText('Silver')).toBeVisible()
  expect(card.getByText('Bronze')).toBeVisible()
  expect(card.getByText(/2,500 quota units/)).toBeVisible()
  expect(card.queryByText(/%/)).not.toBeInTheDocument()
  const pay = card.getByRole('button', { name: 'Paid draw' })
  await user.click(pay)
  const confirmation = await screen.findByRole('alertdialog')
  expect(confirmation).toHaveTextContent('2,500 quota units')
  await user.click(within(confirmation).getByRole('button', { name: 'Cancel' }))
  expect(post).not.toHaveBeenCalled()
  await user.click(pay)
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Confirm and draw',
    })
  )
  expect(await screen.findByRole('status')).toHaveTextContent('No prize')
  expect(post).toHaveBeenCalledOnce()
  expect(post).toHaveBeenCalledWith(
    '/api/rewards/1/draw',
    expect.objectContaining({ expected_cost: 2500 })
  )
})

it('does not show personal odds or require a second click for a free draw', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: { reward: 0 } } })
  const { user } = await openCenter([
    { ...draw, draw_adjustments: [{ user_id: 2, delta_bps: -125 }] },
  ])
  const card = within(await screen.findByRole('article'))
  expect(
    card.queryByText(/higher|lower|not eligible|%/)
  ).not.toBeInTheDocument()
  await user.click(card.getByRole('button', { name: 'Free draw' }))
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(await screen.findByRole('status')).toHaveTextContent('No prize')
  expect(post.mock.calls[0][1]).not.toHaveProperty('adjustment_ack')
})

it('closes a pending confirmation when the admin changes the draw terms', async () => {
  const post = vi.spyOn(api, 'post')
  const { user, client, get } = await openCenter([{ ...draw, cost: 10 }])
  await user.click(await screen.findByRole('button', { name: 'Paid draw' }))
  expect(await screen.findByRole('alertdialog')).toBeVisible()
  get.mockResolvedValueOnce({
    data: {
      success: true,
      data: {
        campaigns: [{ ...draw, cost: 10, version: 5, title: 'Updated rules' }],
      },
    },
  })
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['rewards'] })
  })
  await screen.findByText('Updated rules')
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(post).not.toHaveBeenCalled()
})

const spendDraw = {
  ...draw,
  cost: 25,
  draw_limit: 5,
  draw_threshold: 100,
  free_threshold: 200,
  free_limit: 2,
  spend_groups: ['vip', 'pro'],
}

it('keeps ten free misses to one draw and one personal result refresh per turn', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { cost: 0, reward: 0 } },
  })
  const campaign = { ...draw, draw_limit: 10 }
  const { user, client, get, refresh } = await openCenter([campaign])
  const key = ['rewards', undefined, 'rebates']
  client.setQueryData(key, [])
  const card = within(await screen.findByRole('article'))
  for (let i = 1; i <= 10; i++) {
    get.mockResolvedValueOnce({
      data: { success: true, data: { campaigns: [{ ...campaign, used: i }] } },
    })
    await user.click(await card.findByRole('button', { name: 'Free draw' }))
    await card.findByText(`Draws left: ${10 - i} / 10`)
    await card.findByRole('status')
  }
  expect(post).toHaveBeenCalledTimes(10)
  expect(get).toHaveBeenCalledTimes(11)
  expect(refresh).not.toHaveBeenCalled()
  expect(client.getQueryState(key)?.isInvalidated).toBe(false)
  expect(card.getByRole('button', { name: 'Free draw' })).toBeDisabled()
})

it('shows a local 429 hint without extra requests or automatic retry', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValue({ response: { status: 429 } })
  const { user, get, refresh } = await openCenter([
    { ...spendDraw, spend: 300, effective_cost: 0 },
  ])
  await user.click(await screen.findByRole('button', { name: 'Free draw' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Too many requests'
  )
  expect(post).toHaveBeenCalledOnce()
  expect(get).toHaveBeenCalledOnce()
  expect(refresh).not.toHaveBeenCalled()
})

it('clears the paid dialog when the quoted price becomes free and then paid again', async () => {
  const campaign = { ...spendDraw, spend: 100, effective_cost: 25 }
  const { user, client, get } = await openCenter([campaign])
  await user.click(await screen.findByRole('button', { name: 'Paid draw' }))
  expect(await screen.findByRole('alertdialog')).toBeVisible()
  for (const quote of [{ spend: 200, effective_cost: 0 }, campaign]) {
    get.mockResolvedValueOnce({
      data: { success: true, data: { campaigns: [{ ...campaign, ...quote }] } },
    })
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['rewards'] })
    })
    await screen.findByRole('button', {
      name: quote.effective_cost ? 'Paid draw' : 'Free draw',
      hidden: true,
    })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  }
})

it('blocks entry before the pooled net spend threshold and shows both goals', async () => {
  const { get } = await openCenter([{ ...spendDraw, spend: 50 }])
  const card = within(await screen.findByRole('article'))
  expect(card.getByText('Spend groups: vip, pro')).toBeVisible()
  expect(
    card.getByRole('progressbar', { name: 'Draw entry threshold' })
  ).toHaveAttribute('aria-valuenow', '50')
  expect(
    card.getByRole('progressbar', { name: 'Free draw threshold' })
  ).toHaveAttribute('aria-valuenow', '25')
  expect(card.getByText('Campaign net spend: $0.0001 / $0.0002')).toBeVisible()
  expect(card.getByText('Campaign net spend: $0.0001 / $0.0004')).toBeVisible()
  expect(card.getByText('Free draws available: 0')).toBeVisible()
  expect(card.getByRole('button', { name: 'Paid draw' })).toBeDisabled()
  expect(get).not.toHaveBeenCalledWith('/api/group')
})
it('uses the last earned free draw first and requires new consent for the next paid draw', async () => {
  const campaign = {
    ...spendDraw,
    used: 2,
    free_used: 1,
    spend: 200,
    effective_cost: 0,
  }
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: { reward: 0 } } })
  const { user, get } = await openCenter([campaign])
  const card = within(await screen.findByRole('article'))
  expect(card.getByText('Free draws available: 1')).toBeVisible()
  expect(card.getByText('Draws left: 3 / 5')).toBeVisible()
  expect(card.getByText('Per draw: 0 quota units')).toBeVisible()
  get.mockResolvedValue({
    data: {
      success: true,
      data: {
        campaigns: [{ ...campaign, used: 3, free_used: 2, effective_cost: 25 }],
      },
    },
  })
  await user.click(card.getByRole('button', { name: 'Free draw' }))
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  await card.findByRole('status')
  expect(post).toHaveBeenCalledWith(
    '/api/rewards/1/draw',
    expect.objectContaining({ expected_cost: 0 })
  )
  expect(card.getByText('Free draws available: 0')).toBeVisible()
  expect(card.getByText('Draws left: 2 / 5')).toBeVisible()
  await user.click(card.getByRole('button', { name: 'Paid draw' }))
  const confirmation = await screen.findByRole('alertdialog')
  expect(confirmation).toHaveTextContent('25 quota units')
  expect(post).toHaveBeenCalledOnce()
  await user.click(
    within(confirmation).getByRole('button', { name: 'Confirm and draw' })
  )
  await waitFor(() =>
    expect(post).toHaveBeenLastCalledWith(
      '/api/rewards/1/draw',
      expect.objectContaining({ expected_cost: 25 })
    )
  )
})
it('limits unlimited free draws to remaining attempts and refreshes a rejected quote without charging', async () => {
  const campaign = {
    ...spendDraw,
    spend_groups: [],
    free_limit: 0,
    used: 4,
    free_used: 2,
    spend: 205,
    effective_cost: 0,
  }
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: false, message: 'Price changed' } })
  const { user, get, refresh } = await openCenter([campaign])
  const card = within(await screen.findByRole('article'))
  expect(card.getByText('Spend groups: All Groups')).toBeVisible()
  expect(card.getByText('Free draws available: 1')).toBeVisible()
  get.mockResolvedValueOnce({
    data: {
      success: true,
      data: { campaigns: [{ ...campaign, spend: 100, effective_cost: 25 }] },
    },
  })
  await user.click(card.getByRole('button', { name: 'Free draw' }))
  expect(await card.findByRole('alert')).toHaveTextContent('Price changed')
  expect(await card.findByRole('button', { name: 'Paid draw' })).toBeEnabled()
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(post).toHaveBeenCalledOnce()
  expect(refresh).not.toHaveBeenCalled()
})

it('limits a targeted gift to one free claim and does not show a draw feed', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { prize: '', reward: 20 } },
  })
  const gift = { ...draw, kind: 'gift', fixed: 20, prizes: null }
  const { user } = await openCenter([
    gift,
    { ...gift, id: 2, title: 'Claimed', used: 1 },
  ])
  const card = within(await screen.findByRole('article', { name: 'December' }))
  expect(card.queryByText('Recent draws')).not.toBeInTheDocument()
  expect(
    within(screen.getByRole('article', { name: 'Claimed' })).getByRole('button')
  ).toBeDisabled()
  await user.click(card.getByRole('button', { name: 'Claim gift' }))
  expect(post).toHaveBeenCalledWith(
    '/api/rewards/1/draw',
    expect.objectContaining({ version: 4 })
  )
  expect(await card.findByRole('status')).toHaveTextContent('20 quota units')
})
it('shows logged net spend and automatic rebate terms without a claim action', async () => {
  await openCenter([
    {
      ...draw,
      kind: 'rebate',
      spend: 15,
      threshold: 30,
      rate_bps: 150,
      fixed: 0,
      prizes: [],
    },
  ])
  const card = within(await screen.findByRole('article'))
  expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
  expect(card.getByText(/1.5%/)).toBeVisible()
  expect(card.getByText('Spend groups: All Groups')).toBeVisible()
  expect(card.getByText('Rebate cap per user: Unlimited')).toBeVisible()
  expect(card.queryByRole('button')).not.toBeInTheDocument()
})

it('shows only the capped payout and matching groups without a personal group lookup', async () => {
  const { get } = await openCenter([
    {
      ...draw,
      kind: 'rebate',
      threshold: 100,
      fixed: 75,
      rebate_cap: 30,
      spend_groups: ['vip', 'pro'],
    },
  ])
  const card = within(await screen.findByRole('article'))
  expect(card.getByText('Rebate: $0.00006')).toBeVisible()
  expect(card.queryByText(/0\.00015|quota units/)).not.toBeInTheDocument()
  expect(card.getByText('Rebate cap per user: $0.00006')).toBeVisible()
  expect(card.getByText('Spend groups: vip, pro')).toBeVisible()
  expect(get).not.toHaveBeenCalledWith('/api/group')
})

const entry = {
  id: 2,
  campaign_id: 1,
  kind: 'draw',
  title: 'Winter',
  reward: 0,
  cost: 5,
  prize: '',
  created_at: 1,
}
it('shows legacy rebate terms and credits in the same wallet units as the spend', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CNY',
      usdExchangeRate: 7,
    },
  })
  const { user } = await openCenter(
    [{ ...draw, kind: 'rebate', threshold: 20, spend: 21, fixed: 30 }],
    [{ ...entry, kind: 'rebate', reward: 30, spend: 21 }]
  )
  const card = within(await screen.findByRole('article'))
  expect(card.getByText('Net spend: ¥0.000294 / ¥0.00028')).toBeVisible()
  expect(card.getByText('Rebate: ¥0.00042')).toBeVisible()
  await user.click(screen.getByRole('tab', { name: 'History' }))
  expect(await screen.findByText(/\+¥0.00042/)).toBeVisible()
  expect(screen.getByText('Net spend: ¥0.000294')).toBeVisible()
})

it('shows a one-unit credit in history and the editor preview at a tiny custom rate', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CUSTOM',
      customCurrencyExchangeRate: 0.0001,
      customCurrencySymbol: 'pts',
    },
  })
  useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
  const { user, get } = await openCenter(
    [{ ...draw, kind: 'rebate', threshold: 2, spend: 1, fixed: 1 }],
    [{ ...entry, kind: 'rebate', reward: 1, spend: 2 }]
  )
  const card = await screen.findByRole('article')
  expect
    .soft(card)
    .toHaveTextContent('Net spend: pts 0.0000000002 / pts 0.0000000004')
  await user.click(screen.getByRole('tab', { name: 'History' }))
  expect
    .soft(await screen.findByText(/\+pts/))
    .toHaveTextContent('+pts 0.0000000002')
  await user.click(screen.getByRole('tab', { name: 'Manage' }))
  const edit = await screen.findByRole('button', { name: 'Edit' })
  get.mockResolvedValueOnce({ data: { success: true, data: [] } })
  await user.click(edit)
  const dialog = screen.getByRole('dialog', { name: 'Edit campaign' })
  expect(dialog).toHaveTextContent('Effective amount: pts 0.0000000002')
})

it('shows an empty campaign state and supports keyboard access to private history', async () => {
  const { user } = await openCenter([], [entry])
  expect(await screen.findByText('No campaigns available')).toBeVisible()
  const active = screen.getByRole('tab', { name: 'Campaigns' })
  active.focus()
  await user.keyboard('{ArrowRight}{Enter}')
  expect(screen.getByRole('tab', { name: 'History' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  expect(await screen.findByText('Winter')).toBeVisible()
  expect(screen.getByText(/5 quota units/)).toBeVisible()
  expect(screen.queryByText(/#45/)).not.toBeInTheDocument()
})
it('requests admin data only after authorization and selection, without exposing any history', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
  const { user, get } = await openCenter([draw], [entry])
  expect(get.mock.calls.map(([url]) => url)).not.toContain('/api/rewards/admin')
  await user.click(screen.getByRole('tab', { name: 'Manage' }))
  expect(
    await screen.findByRole('button', { name: 'Create campaign' })
  ).toBeVisible()
  expect(get).toHaveBeenCalledWith('/api/rewards/admin', {
    disableDuplicate: true,
  })
  expect(screen.queryByText('Winter')).not.toBeInTheDocument()
})

it('refreshes the admin list after deletion even while an older poll is pending', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
  const { user, get, client } = await openCenter([draw])
  await user.click(screen.getByRole('tab', { name: 'Manage' }))
  await user.click(await screen.findByRole('button', { name: 'Delete' }))
  const prompt = within(await screen.findByRole('alertdialog'))
  get.mockRestore()
  const originalAdapter = api.defaults.adapter
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const pollStarted = vi.fn()
  let deleted = false
  api.defaults.adapter = async (config) => {
    if (config.method === 'delete') deleted = true
    const campaigns = deleted ? [] : [draw]
    if (!deleted) {
      pollStarted(config.url)
      await pending
    }
    return {
      config,
      status: 200,
      statusText: 'OK',
      headers: {},
      data: { success: true, data: { campaigns } },
    }
  }
  try {
    const poll = client.refetchQueries({ queryKey: ['rewards', 1, 'admin'] })
    await waitFor(() =>
      expect(pollStarted).toHaveBeenCalledWith('/api/rewards/admin')
    )
    await user.click(prompt.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('No campaigns available')).toBeVisible()
    release()
    await poll
    expect(
      screen.queryByRole('heading', { name: 'December' })
    ).not.toBeInTheDocument()
  } finally {
    release()
    api.defaults.adapter = originalAdapter
  }
})

it.each(['draw', 'rebate', 'gift'])(
  'confirms deleting a %s by version and refreshes the list',
  async (kind) => {
    useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
    const remove = vi
      .spyOn(api, 'delete')
      .mockResolvedValue({ data: { success: true } })
    const { user, get } = await openCenter([{ ...draw, kind }])
    await user.click(screen.getByRole('tab', { name: 'Manage' }))
    const trigger = await screen.findByRole('button', { name: 'Delete' })
    await user.click(trigger)
    const prompt = within(await screen.findByRole('alertdialog'))
    expect(prompt.getByText(/December/)).toBeVisible()
    if (kind === 'rebate') {
      expect(prompt.getByText(/Unpaid rebates will be canceled/)).toBeVisible()
    }
    await user.click(prompt.getByRole('button', { name: 'Cancel' }))
    expect(remove).not.toHaveBeenCalled()
    await user.click(trigger)
    get.mockResolvedValue({
      data: { success: true, data: { campaigns: [], history: [] } },
    })
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Delete',
      })
    )
    await waitFor(() =>
      expect(remove).toHaveBeenCalledWith('/api/rewards/admin/1', {
        data: { version: 4 },
      })
    )
    expect(remove).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('No campaigns available')).toBeVisible()
  }
)

it('keeps the campaign when deletion is rejected', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
  vi.spyOn(api, 'delete').mockResolvedValue({
    data: {
      success: false,
      message: 'Reward rules changed. Refresh and try again.',
    },
  })
  const { user } = await openCenter([draw])
  await user.click(screen.getByRole('tab', { name: 'Manage' }))
  await user.click(await screen.findByRole('button', { name: 'Delete' }))
  const prompt = within(await screen.findByRole('alertdialog'))
  await user.click(prompt.getByRole('button', { name: 'Delete' }))
  expect(await prompt.findByRole('alert')).toHaveTextContent(
    /Reward rules changed/
  )
  await user.click(prompt.getByRole('button', { name: 'Cancel' }))
  expect(await screen.findByRole('heading', { name: 'December' })).toBeVisible()
})

it('allows an admin to correct an active rebate and preserve its scope', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
  const campaign = {
    ...draw,
    kind: 'rebate',
    draw_limit: 0,
    allow_users: [4, 5],
    deny_users: [],
    prizes: [],
    threshold: 50,
    rebate_cap: 5,
    spend_groups: ['old'],
    fixed: 10,
    rate_bps: 0,
  }
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: campaign } })
  const { user, get } = await openCenter([campaign])
  await user.click(screen.getByRole('tab', { name: 'Manage' }))
  const edit = await screen.findByRole('button', { name: 'Edit' })
  get.mockResolvedValueOnce({ data: { success: true, data: ['vip'] } })
  await user.click(edit)
  const dialog = within(screen.getByRole('dialog', { name: 'Edit campaign' }))
  expect(dialog.getByLabelText('Title')).toBeEnabled()
  expect(dialog.getByLabelText(/Rebate cap/)).toBeEnabled()
  expect(dialog.getByLabelText(/Net spend threshold.*USD/)).toHaveDisplayValue(
    '0.0001'
  )
  expect(dialog.getByLabelText(/Fixed amount.*USD/)).toHaveDisplayValue(
    '0.00002'
  )
  expect(dialog.getByLabelText('Spend groups')).toBeEnabled()
  expect(dialog.getByText('old')).toBeVisible()
  const threshold = dialog.getByLabelText(/Net spend threshold/)
  await user.clear(threshold)
  await user.type(threshold, '20')
  const award = dialog.getByLabelText(/Fixed amount/)
  await user.clear(award)
  await user.type(award, '2.5')
  await user.click(dialog.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/rewards/admin/1',
      expect.objectContaining({
        version: campaign.version,
        enabled: true,
        threshold: 10000000,
        fixed: 1250000,
        spend_groups: ['old'],
        rebate_cap: 5,
        start_at: campaign.start_at,
        end_at: campaign.end_at,
      })
    )
  )
})

it('converts a CNY 20 threshold, fractional fixed rebate and cap before saving', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CNY',
      usdExchangeRate: 7,
    },
  })
  useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: {} } })
  const { user, get } = await openCenter([])
  await user.click(screen.getByRole('tab', { name: 'Manage' }))
  await user.click(
    await screen.findByRole('button', { name: 'Create campaign' })
  )
  const dialog = within(screen.getByRole('dialog', { name: 'Create campaign' }))
  get.mockResolvedValueOnce({ data: { success: true, data: [] } })
  await user.selectOptions(dialog.getByLabelText('Type'), 'rebate')
  await user.type(dialog.getByLabelText('Title'), 'Winter')
  await user.type(dialog.getByLabelText(/Net spend threshold/), '20')
  await user.type(dialog.getByLabelText(/Rebate cap per user/), '10')
  await user.type(dialog.getByLabelText(/Fixed amount/), '3.5')
  expect(dialog.getByLabelText(/Net spend threshold.*CNY/)).toHaveDisplayValue(
    '20'
  )
  expect(dialog.getByText(/¥20\.000008/)).toBeVisible()
  expect(dialog.getByText(/¥9\.99999/)).toBeVisible()
  expect(dialog.queryByText(/Use whole quota units/)).not.toBeInTheDocument()
  await user.click(dialog.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/rewards/admin',
      expect.objectContaining({
        threshold: 1428572,
        rebate_cap: 714285,
        fixed: 250000,
      })
    )
  )
})

it('creates a capped rebate and keeps selected groups across mode changes', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: {} } })
  const { user, get } = await openCenter([])
  await user.click(screen.getByRole('tab', { name: 'Manage' }))
  await user.click(
    await screen.findByRole('button', { name: 'Create campaign' })
  )
  const dialog = within(screen.getByRole('dialog', { name: 'Create campaign' }))
  expect(get).not.toHaveBeenCalledWith('/api/group')
  get.mockResolvedValueOnce({ data: { success: true, data: ['vip', 'pro'] } })
  await user.selectOptions(dialog.getByLabelText('Type'), 'rebate')
  await user.type(dialog.getByLabelText('Title'), 'Winter')
  await user.type(dialog.getByLabelText(/Net spend threshold.*USD/), '100')
  const cap = dialog.getByLabelText(/Rebate cap per user.*USD/)
  expect(cap).toHaveDisplayValue('')
  await user.type(cap, '12')
  const groups = dialog.getByLabelText('Spend groups')
  expect(groups).toHaveAttribute('placeholder', 'All Groups')
  await user.click(groups)
  await user.click(await screen.findByRole('option', { name: 'vip' }))
  await user.click(await screen.findByRole('option', { name: 'pro' }))
  await user.keyboard('{Escape}')
  await user.selectOptions(dialog.getByLabelText('Rebate type'), 'rate')
  await user.type(dialog.getByLabelText('Rebate rate (%)'), '15')
  await user.click(dialog.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/rewards/admin',
      expect.objectContaining({
        rate_bps: 1500,
        threshold: 50000000,
        rebate_cap: 6000000,
        spend_groups: ['vip', 'pro'],
      })
    )
  )
})

it('retains a retired group when editing a draw after a failed group lookup', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
  const campaign = {
    ...draw,
    start_at: 4102444700,
    cost: 5,
    spend_groups: ['retired'],
    draw_threshold: 10,
    free_threshold: 20,
    free_limit: 1,
  }
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: campaign } })
  const { user, get } = await openCenter([campaign])
  await user.click(screen.getByRole('tab', { name: 'Manage' }))
  const edit = await screen.findByRole('button', { name: 'Edit' })
  get.mockResolvedValueOnce({ data: { success: false, message: 'Offline' } })
  await user.click(edit)
  const dialog = within(screen.getByRole('dialog', { name: 'Edit campaign' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent('Offline')
  expect(dialog.getByLabelText('Spend groups')).toBeDisabled()
  expect(dialog.getByText('retired')).toBeVisible()
  expect(dialog.getByLabelText(/Draw entry threshold.*USD/)).toHaveDisplayValue(
    '0.00002'
  )
  const threshold = dialog.getByLabelText(/Free draw threshold.*USD/)
  await user.clear(threshold)
  expect(dialog.queryByLabelText(/Free draw limit/)).not.toBeInTheDocument()
  await user.type(threshold, '3.5')
  expect(dialog.getByLabelText(/Free draw limit/)).toHaveDisplayValue('1')
  get.mockResolvedValueOnce({ data: { success: true, data: ['pro'] } })
  await user.click(dialog.getByRole('button', { name: 'Retry' }))
  await waitFor(() =>
    expect(dialog.getByLabelText('Spend groups')).toBeEnabled()
  )
  expect(dialog.getByText('retired')).toBeVisible()
  await user.click(dialog.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/rewards/admin/1',
      expect.objectContaining({
        draw_threshold: 10,
        free_threshold: 1750000,
        free_limit: 1,
        spend_groups: ['retired'],
      })
    )
  )
})

it('creates a paid campaign using admin-only odds and keeps the form open on business failure', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: false, message: 'Save failed' } })
  const { user } = await openCenter([])
  await user.click(screen.getByRole('tab', { name: 'Manage' }))
  await user.click(
    await screen.findByRole('button', { name: 'Create campaign' })
  )
  const dialog = within(screen.getByRole('dialog', { name: 'Create campaign' }))
  await user.type(dialog.getByLabelText('Title'), 'Winter')
  const fee = dialog.getByLabelText('Cost per draw (0 = free)')
  await user.clear(fee)
  await user.type(fee, '25')
  await user.type(dialog.getByLabelText('Prize name'), 'Gold')
  await user.type(dialog.getByLabelText('Quota'), '100')
  await user.type(dialog.getByLabelText('Probability (%)'), '1.25')
  expect(dialog.getByText(/98.75%/)).toBeVisible()
  await user.click(dialog.getByRole('button', { name: 'Save' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent('Save failed')
  expect(post).toHaveBeenCalledWith(
    '/api/rewards/admin',
    expect.objectContaining({
      cost: 25,
      prizes: [{ name: 'Gold', quota: 100, bps: 125 }],
    })
  )
})

it('keeps long campaign titles contained and shows exact amounts after changing languages', async () => {
  const title = 'A'.repeat(80)
  await openCenter([
    { ...spendDraw, title, cost: 123456, draw_limit: 1000, free_limit: 1000 },
  ])
  const card = await screen.findByRole('article', { name: title })
  expect(card).toHaveClass('min-w-0', 'wrap-anywhere')
  expect(within(card).getByText(/123,456 quota units/)).toBeVisible()
  expect(within(card).getByText(/up to 1,000/)).toBeVisible()
  for (const language of [
    'zhCN',
    'zhTW',
    'fr',
    'ru',
    'ja',
    'vi',
    'invalid_!',
    'en',
  ]) {
    await act(async () => {
      await i18next.changeLanguage(language)
    })
    expect(within(card).getByText(/123.456 quota units/)).toBeVisible()
    expect(within(card).getByText(/up to 1.000/)).toBeVisible()
  }
})
it('prevents another gift claim after a successful response even if the refetch is stale', async () => {
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { id: 1, prize: '', reward: 20 } },
  })
  const { user } = await openCenter([{ ...draw, kind: 'gift', fixed: 20 }])
  await user.click(await screen.findByRole('button', { name: 'Claim gift' }))
  await screen.findByRole('status')
  expect(screen.getByRole('button', { name: 'Claimed' })).toBeDisabled()
})
it('shows an inline failure and does not refresh the wallet on a rejected draw', async () => {
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: false, message: 'Reward unavailable' },
  })
  const { user, refresh } = await openCenter([draw])
  await user.click(await screen.findByRole('button', { name: 'Free draw' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Reward unavailable'
  )
  expect(refresh).not.toHaveBeenCalled()
})

it('keeps unsaved admin edits when a background refresh fails', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
  const { user, get, client } = await openCenter([])
  await user.click(screen.getByRole('tab', { name: 'Manage' }))
  await user.click(
    await screen.findByRole('button', { name: 'Create campaign' })
  )
  const title = screen.getByLabelText('Title')
  await user.type(title, 'Winter')
  get.mockRejectedValueOnce(new Error('Offline'))
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['rewards'] })
  })
  await waitFor(() => expect(screen.getByText('Offline')).toBeInTheDocument())
  expect(title).toBeVisible()
  expect(title).toHaveValue('Winter')
})

it('discards a wallet estimate if the signed-in account changes mid-request', async () => {
  const auth = useAuthStore.getState().auth
  auth.setUser({ id: 1, role: 1, username: 'first' })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { campaigns: [{ kind: 'rebate', estimated_rebate: 50 }] },
    },
  })
  const response = getWalletRebates(1)
  auth.setUser({ id: 2, role: 1, username: 'second' })
  expect(await response).toEqual([])
})

it('normalizes omitted self lists and drops admin history before caching', async () => {
  const config = {
    ...draw,
    allow_users: [1],
    deny_users: [7],
    draw_adjustments: [{ user_id: 2, delta_bps: -25 }],
  }
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce({ data: { success: true, data: {} } })
    .mockResolvedValueOnce({
      data: { success: true, data: { campaigns: [config], history: [entry] } },
    })
    .mockResolvedValueOnce({
      data: { success: true, data: { campaigns: [config], history: [entry] } },
    })
  expect(await getRewards('self')).toEqual({ campaigns: [], history: [] })
  const own = await getRewards('self')
  expect(own.history).toEqual([entry])
  expect(own.campaigns[0]).not.toHaveProperty('allow_users')
  expect(own.campaigns[0]).not.toHaveProperty('deny_users')
  expect(own.campaigns[0]).not.toHaveProperty('draw_adjustments')
  expect(own.campaigns[0].prizes).toEqual([{ name: 'Gold', quota: 100 }])
  expect(await getRewards('admin')).toEqual({
    campaigns: [config],
    history: [],
  })
})

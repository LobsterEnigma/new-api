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

import { RewardsCenter } from '..'
import { getRewards } from '../api'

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

afterEach(() => useAuthStore.getState().auth.setUser(null))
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
  expect(get).toHaveBeenCalledWith('/api/rewards/self')
  expect(card.queryByText(/%/)).not.toBeInTheDocument()
  expect(card.getByRole('button', { name: 'Free draw' })).toBeEnabled()
  expect(card.getByText('Draws left: 2 / 2')).toBeVisible()
  expect(card.getByText('Gold')).toBeVisible()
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
  expect(card.queryByRole('button')).not.toBeInTheDocument()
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
  expect(get).not.toHaveBeenCalledWith('/api/rewards/admin')
  await user.click(screen.getByRole('tab', { name: 'Manage' }))
  expect(
    await screen.findByRole('button', { name: 'Create campaign' })
  ).toBeVisible()
  expect(get).toHaveBeenCalledWith('/api/rewards/admin')
  expect(screen.queryByText('Winter')).not.toBeInTheDocument()
})

it('allows an admin to pause a running rebate without changing its locked terms', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, role: 10, username: 'admin' })
  const campaign = {
    ...draw,
    kind: 'rebate',
    draw_limit: 0,
    allow_users: [4, 5],
    deny_users: [],
    prizes: [],
    threshold: 50,
    fixed: 10,
    rate_bps: 0,
  }
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: campaign } })
  const { user } = await openCenter([campaign])
  await user.click(screen.getByRole('tab', { name: 'Manage' }))
  await user.click(await screen.findByRole('button', { name: 'Edit' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Edit campaign' }))
  expect(dialog.getByLabelText('Title')).toBeDisabled()
  await user.click(dialog.getByRole('switch', { name: 'Enabled' }))
  await user.click(dialog.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/rewards/admin/1', {
      ...campaign,
      enabled: false,
    })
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
  await openCenter([{ ...draw, title, cost: 123456 }])
  const card = await screen.findByRole('article', { name: title })
  expect(card).toHaveClass('min-w-0', 'wrap-anywhere')
  expect(within(card).getByText(/123,456 quota units/)).toBeVisible()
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

it('normalizes omitted self lists and drops admin history before caching', async () => {
  const config = { ...draw, allow_users: [1], deny_users: [7] }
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
  expect(own.campaigns[0].prizes).toEqual([{ name: 'Gold', quota: 100 }])
  expect(await getRewards('admin')).toEqual({
    campaigns: [config],
    history: [],
  })
})

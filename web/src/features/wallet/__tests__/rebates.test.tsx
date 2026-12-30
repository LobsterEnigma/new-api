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
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { formatTimestamp } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { Wallet } from '..'
import { WalletRebates } from '../components/WalletRebates'

const user = { id: 45, username: 'wallet', role: 1 }
const rebate = {
  id: 1,
  kind: 'rebate',
  title: 'December',
  enabled: true,
  start_at: 1,
  end_at: 4102444800,
  spend_groups: ['vip', 'pro'],
  spend: 2500000,
  threshold: 5000000,
  fixed: 0,
  rate_bps: 150,
  rebate_cap: 1000000,
  estimated_rebate: 0,
}

afterEach(async () => {
  cleanup()
  focusManager.setFocused(undefined)
  vi.useRealTimers()
  useAuthStore.getState().auth.setUser(null)
  useSystemConfigStore
    .getState()
    .setConfig({ currency: DEFAULT_CURRENCY_CONFIG })
  localStorage.clear()
  await i18next.changeLanguage('en')
})

function rebateResponse(campaigns: unknown[]) {
  return { data: { success: true, data: { campaigns } } }
}

function showRebates(campaigns: unknown[]) {
  useAuthStore.getState().auth.setUser(user)
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false, staleTime: 10000 },
    },
  })
  const get = vi.spyOn(api, 'get').mockResolvedValue(rebateResponse(campaigns))
  render(
    <QueryClientProvider client={client}>
      <WalletRebates />
    </QueryClientProvider>
  )
  return { client, get }
}

function showWallet(complianceConfirmed?: boolean) {
  useAuthStore.getState().auth.setUser(user)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const responses: Record<string, unknown> = {
    '/api/status': { business_plugins: ['rebate'] },
    '/api/user/self': user,
    '/api/user/topup/info': {
      payment_compliance_confirmed: complianceConfirmed,
    },
    '/api/user/aff': '',
    '/api/subscription/self': {},
    '/api/subscription/plans': [],
    '/api/rewards/rebates': { campaigns: [rebate] },
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: { success: true, data: responses[url] },
  }))
  render(
    <QueryClientProvider client={client}>
      <Wallet />
    </QueryClientProvider>
  )
  return get
}

it('does not request or show wallet rebates when payment compliance is unconfirmed', async () => {
  const get = showWallet(false)
  await screen.findByText('Add Funds')
  expect(get.mock.calls.map(([url]) => url)).not.toContain(
    '/api/rewards/rebates'
  )
  expect(
    screen.queryByRole('region', { name: 'Active rebates' })
  ).not.toBeInTheDocument()
})

it('shows the active rebate between wallet stats and funding without a claim action', async () => {
  showWallet()
  const balance = await screen.findByText('Current Balance')
  const funds = await screen.findByText('Add Funds')
  const region = await screen.findByRole('region', { name: 'Active rebates' })
  expect(region).toHaveClass('w-full')
  expect(region.previousElementSibling).toContainElement(balance)
  expect(region.nextElementSibling).toContainElement(funds)
  const row = within(region).getByRole('article', { name: rebate.title })
  expect(row).toHaveTextContent('Spend groups: vip, pro')
  expect(row).toHaveTextContent('Rebate: 1.5%')
  expect(row).toHaveTextContent(`Ends ${formatTimestamp(rebate.end_at)}`)
  expect(region).toHaveTextContent(/automatic rebate at the end/)
  expect(
    within(row).getByRole('progressbar', { name: 'Net spend' })
  ).toHaveAttribute('aria-valuenow', '50')
  expect(within(row).getByLabelText('Estimated rebate')).toBeVisible()
  expect(within(row).queryByRole('button')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Rewards center' })).toBeVisible()
})

it('shows the remaining spend and capped or unlimited terms for each rebate, including the exact threshold', async () => {
  const title = 'X'.repeat(80)
  showRebates([
    rebate,
    {
      ...rebate,
      id: 2,
      title,
      spend_groups: [],
      spend: 5000000,
      fixed: 3000000,
      rate_bps: 0,
      estimated_rebate: 1000000,
    },
    {
      ...rebate,
      id: 3,
      title: 'Monthly',
      spend: 6000000,
      rebate_cap: 0,
      estimated_rebate: 90000,
    },
  ])
  const below = await screen.findByRole('article', { name: rebate.title })
  expect(below).toHaveTextContent('Net spend: $5 / $10')
  expect(below).toHaveTextContent('$5 more to qualify')
  expect(within(below).getByLabelText('Estimated rebate')).toHaveTextContent(
    '$0'
  )
  const met = screen.getByRole('article', { name: title })
  expect(met).toHaveClass('grid-cols-1', 'md:grid-cols-3', 'wrap-anywhere')
  expect(met).toHaveTextContent('Spend groups: All Groups')
  expect(met).toHaveTextContent('Rebate: $2')
  expect(met).toHaveTextContent('Rebate cap per user: $2')
  expect(met).toHaveTextContent('Threshold met')
  expect(within(met).getByLabelText('Estimated rebate')).toHaveTextContent('$2')
  const over = screen.getByRole('article', { name: 'Monthly' })
  expect(over).toHaveTextContent('Rebate cap per user: Unlimited')
  expect(within(over).getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    '100'
  )
  expect(within(over).getByLabelText('Estimated rebate')).toHaveTextContent(
    '$0.18'
  )
})

it('preserves single-unit differences in wallet currency across language changes', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CNY',
      usdExchangeRate: 7,
    },
  })
  showRebates([
    { ...rebate, spend: 4999999 },
    {
      ...rebate,
      id: 2,
      title: 'Small',
      spend: 5000000,
      rebate_cap: 1,
      estimated_rebate: 1,
    },
  ])
  const row = await screen.findByRole('article', { name: rebate.title })
  expect(row).toHaveTextContent('Net spend: ¥69.999986 / ¥70')
  expect(row).toHaveTextContent('¥0.000014 more to qualify')
  const estimate = within(
    screen.getByRole('article', { name: 'Small' })
  ).getByLabelText('Estimated rebate')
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
    if (language === 'fr') expect(estimate).toHaveTextContent('0,000014')
    expect(estimate).toHaveTextContent(/0[.,]000014/)
    expect(row).toHaveTextContent(/69[.,]999986/)
  }
})

it('preserves ten decimal places for one quota unit at a tiny custom rate', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CUSTOM',
      quotaPerUnit: 500000,
      customCurrencyExchangeRate: 0.0001,
      customCurrencySymbol: 'pts',
    },
  })
  showRebates([
    {
      ...rebate,
      spend: 2,
      threshold: 1,
      fixed: 1,
      rate_bps: 0,
      rebate_cap: 1,
      estimated_rebate: 1,
    },
  ])
  const row = await screen.findByRole('article', { name: rebate.title })
  expect(row).toHaveTextContent(
    'Net spend: pts 0.0000000004 / pts 0.0000000002'
  )
  expect(row).toHaveTextContent('Rebate cap per user: pts 0.0000000002')
  expect(within(row).getByLabelText('Estimated rebate')).toHaveTextContent(
    'pts 0.0000000002'
  )
})

it.each([
  [1e-100, 105],
  [1e-320, 325],
])(
  'keeps adjacent wallet amounts distinct beyond Intl precision at rate %s',
  async (rate, zeros) => {
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CUSTOM',
        quotaPerUnit: 500000,
        customCurrencyExchangeRate: rate,
        customCurrencySymbol: 'pts',
      },
    })
    showRebates([{ ...rebate, spend: 1, threshold: 2, rebate_cap: 0 }])
    const row = await screen.findByRole('article', { name: rebate.title })
    const prefix = `pts 0.${'0'.repeat(zeros)}`
    expect(
      within(row).getByText(`Net spend: ${prefix}2 / ${prefix}4`)
    ).toBeVisible()
    expect(within(row).getByLabelText('Estimated rebate')).toHaveTextContent(
      /^pts 0$/
    )
  }
)

it('hides a cached estimate after a failed refresh and restores it only on success', async () => {
  const { client, get } = showRebates([rebate])
  await screen.findByRole('article')
  get.mockRejectedValueOnce(new Error('Offline'))
  await act(async () => {
    await client.invalidateQueries({
      queryKey: ['rewards', user.id, 'rebates'],
    })
  })
  await waitFor(() =>
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  )
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['rewards'] })
  })
  expect(await screen.findByRole('article')).toBeVisible()
})

it('drops prior estimates on switching accounts, logout and a return to an empty account', async () => {
  const { get } = showRebates([rebate])
  await screen.findByRole('article', { name: rebate.title })
  get.mockResolvedValueOnce(rebateResponse([{ ...rebate, title: 'Other' }]))
  act(() => useAuthStore.getState().auth.setUser({ ...user, id: 46 }))
  expect(screen.queryByRole('region')).not.toBeInTheDocument()
  expect(await screen.findByRole('article', { name: 'Other' })).toBeVisible()
  act(() => useAuthStore.getState().auth.setUser(null))
  expect(screen.queryByRole('region')).not.toBeInTheDocument()
  expect(get).toHaveBeenCalledTimes(2)
  get.mockResolvedValueOnce(rebateResponse([]))
  act(() => useAuthStore.getState().auth.setUser(user))
  expect(screen.queryByRole('region')).not.toBeInTheDocument()
  expect(get).toHaveBeenCalledTimes(3)
})

it('refreshes the server estimate every 15 seconds in the foreground and on refocus, hiding an empty result', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  focusManager.setFocused(true)
  const { get } = showRebates([rebate])
  await screen.findByRole('article')
  get.mockResolvedValueOnce(
    rebateResponse([{ ...rebate, spend: 6000000, estimated_rebate: 90000 }])
  )
  await act(async () => vi.advanceTimersByTimeAsync(14999))
  expect(get).toHaveBeenCalledOnce()
  await act(async () => vi.advanceTimersByTimeAsync(1))
  expect(get).toHaveBeenCalledTimes(2)
  await screen.findByText('Threshold met')
  expect(screen.getByLabelText('Estimated rebate')).toHaveTextContent('$0.18')
  focusManager.setFocused(false)
  await act(async () => vi.advanceTimersByTimeAsync(15000))
  expect(get).toHaveBeenCalledTimes(2)
  get.mockResolvedValueOnce(rebateResponse([]))
  await act(async () => focusManager.setFocused(true))
  await waitFor(() =>
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  )
})

it('refreshes the displayed estimate by keyboard without opening the rewards center', async () => {
  const keyboard = userEvent.setup()
  const { get } = showRebates([rebate])
  await screen.findByRole('article')
  const refresh = screen.getByRole('button', { name: 'Refresh' })
  get.mockResolvedValueOnce(
    rebateResponse([{ ...rebate, spend: 5000000, estimated_rebate: 75000 }])
  )
  await keyboard.tab()
  expect(refresh).toHaveFocus()
  await keyboard.keyboard('{Enter}')
  expect(await screen.findByText('Threshold met')).toBeVisible()
  expect(screen.getByLabelText('Estimated rebate')).toHaveTextContent('$0.15')
  expect(get).toHaveBeenCalledTimes(2)
})

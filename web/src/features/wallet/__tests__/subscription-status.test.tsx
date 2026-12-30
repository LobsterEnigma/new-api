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
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { beforeEach, expect, it, vi } from 'vitest'

import type { UserSubscription } from '@/features/subscriptions/types'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'

import { SubscriptionPlansCard } from '../components/subscription-plans-card'

vi.mock(
  '@/features/subscriptions/components/dialogs/subscription-purchase-dialog',
  () => ({ SubscriptionPurchaseDialog: () => null })
)

const i18n = createInstance()

beforeEach(async () => {
  await i18n.use(initReactI18next).init({
    lng: 'zh',
    fallbackLng: false,
    nsSeparator: false,
    resources: { zh },
  })
})

function renderWallet(...overrides: Partial<UserSubscription>[]) {
  const now = Math.floor(Date.now() / 1000)
  const records = overrides.map((fields, index) => ({
    subscription: {
      id: index + 1,
      plan_id: 1,
      user_id: 1,
      status: 'active',
      start_time: now - 3600,
      end_time: now + 86400,
      amount_total: 500000,
      amount_used: 500000,
      ...fields,
    },
  }))
  const active = structuredClone(records).filter(
    ({ subscription: s }) => s.status === 'active' && s.end_time > now
  )
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/subscription/self'
          ? {
              subscriptions: structuredClone(active),
              all_subscriptions: structuredClone(records),
              billing_preference: 'subscription_first',
            }
          : [],
    },
  }))
  render(
    <I18nextProvider i18n={i18n}>
      <SubscriptionPlansCard enhanced topupInfo={null} />
    </I18nextProvider>
  )
  return { records, active }
}

it('labels an exhausted subscription as used up without losing the next reset or disabling billing preferences', async () => {
  renderWallet({ next_reset_time: Math.floor(Date.now() / 1000) + 3600 })
  expect(await screen.findByText('已使用 100%')).toBeVisible()
  expect(screen.getByText('已用完')).toBeVisible()
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  expect(screen.queryByText('生效')).not.toBeInTheDocument()
  expect(screen.queryByText('已过期')).not.toBeInTheDocument()
  expect(screen.getByText(/下一次重置/)).toBeVisible()
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
  for (const name of ['优先订阅', '仅用订阅']) {
    expect(await screen.findByRole('option', { name })).not.toHaveAttribute(
      'aria-disabled',
      'true'
    )
  }
})

it('separates used-up subscriptions from active and expired totals', async () => {
  renderWallet({}, { amount_used: 1 }, { end_time: 1 }, { amount_total: 0 })
  expect(await screen.findByText('1 已用完')).toBeVisible()
  expect(screen.getByText('2 活跃')).toBeVisible()
  expect(screen.queryByText('已过期')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /显示全部/ }))
  expect(screen.getAllByText('生效')).toHaveLength(2)
  expect(screen.getByText('已过期')).toBeVisible()
  expect(screen.getByText(/无限制/)).toBeVisible()
})

it('uses the displayed records for totals when the active query still shows pre-reset usage', async () => {
  const { records } = renderWallet({})
  expect(await screen.findByText('已用完')).toBeVisible()
  expect(screen.queryByText('1 活跃')).not.toBeInTheDocument()
  records[0].subscription.amount_used = 0
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  expect(await screen.findByText('生效')).toBeVisible()
  expect(screen.getByRole('progressbar')).toBeVisible()
  expect(screen.queryByText('已用完')).not.toBeInTheDocument()
  expect(screen.getByText('1 活跃')).toBeVisible()
})

it('keeps server eligibility separate from the displayed subscription counts', async () => {
  const { active } = renderWallet({})
  expect(await screen.findByText('1 已用完')).toBeVisible()
  active.pop()
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  expect(await screen.findByText(/当前无生效订阅/)).toBeVisible()
  expect(screen.getByText('1 已用完')).toBeVisible()
  expect(screen.queryByText('无生效')).not.toBeInTheDocument()
})

it('updates remaining days at exactly one day left and then expires', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  try {
    const now = Math.floor(Date.now() / 1000)
    vi.setSystemTime(now * 1000)
    renderWallet({ end_time: now + 86401 })
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => vi.advanceTimersByTimeAsync(999))
    expect(screen.getByText('剩余 2 天')).toBeVisible()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(screen.getByText('剩余 1 天')).toBeVisible()
    await act(() => vi.advanceTimersByTimeAsync(86400000))
    expect(screen.getByText('已过期')).toBeVisible()
  } finally {
    vi.useRealTimers()
  }
})

it('stops showing used up at expiry even if the wallet stays open', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  try {
    const end = Math.floor(Date.now() / 1000) + 10
    renderWallet({ end_time: end })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByText('已用完')).toBeVisible()
    await act(() => vi.advanceTimersByTimeAsync(10000))
    expect(screen.getByText('已过期')).toBeVisible()
    expect(screen.queryByText('1 已用完')).not.toBeInTheDocument()
  } finally {
    vi.useRealTimers()
  }
})

it.each([
  ['生效', { amount_used: 499999 }],
  ['已取消', { status: 'cancelled' }],
  ['已过期', { status: 'expired' }],
  ['已用完', { amount_used: 500001 }],
] as const)(
  'shows %s for %o using raw quota and lifecycle status',
  async (label, fields) => {
    renderWallet(fields)
    expect(await screen.findByText(label)).toBeVisible()
    if (label === '生效') {
      // A remaining unit still counts even when the percentage rounds to 100%.
      expect(screen.getByRole('progressbar')).toBeVisible()
    } else {
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    }
    if (label !== '已用完') {
      expect(screen.queryByText('已用完')).not.toBeInTheDocument()
    }
  }
)

it('filters by usable group and keeps unrestricted plans and purchase limits visible', async () => {
  const plans = [
    { id: 1, title: 'Alpha', allowed_groups: ['A'], max_purchase_per_user: 1 },
    { id: 2, title: 'Beta', allowed_groups: ['B'] },
    { id: 3, title: 'Universal', allowed_groups: [] },
  ].map((plan) => ({
    plan: {
      duration_unit: 'month',
      duration_value: 1,
      price_amount: 9.9,
      total_amount: 500000,
      ...plan,
    },
  }))
  const records = [
    {
      subscription: {
        id: 1,
        plan_id: 1,
        status: 'expired',
        end_time: 1,
        amount_total: 1,
        amount_used: 1,
      },
    },
  ]
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/subscription/self'
          ? { subscriptions: [], all_subscriptions: records }
          : plans,
    },
  }))
  render(
    <I18nextProvider i18n={i18n}>
      <SubscriptionPlansCard enhanced topupInfo={null} />
    </I18nextProvider>
  )
  fireEvent.click(await screen.findByRole('button', { name: 'A' }))
  expect(screen.queryByText('Beta')).not.toBeInTheDocument()
  expect(screen.getByText('Universal')).toBeVisible()
  expect(screen.getAllByText('$9.90')).toHaveLength(2)
  expect(
    screen.getByRole('button', { name: i18n.t('Limit Reached') })
  ).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '全部' }))
  expect(screen.getByText('Beta')).toBeVisible()
})

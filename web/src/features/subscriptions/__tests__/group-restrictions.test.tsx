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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SubscriptionPlansCard } from '@/features/wallet/components/subscription-plans-card'
import { api } from '@/lib/api'

import { SubscriptionsMutateDrawer } from '../components/subscriptions-mutate-drawer'
import { SubscriptionsProvider } from '../components/subscriptions-provider'
import type { SubscriptionPlan } from '../types'

const plan: SubscriptionPlan = {
  id: 7,
  title: 'Pro',
  price_amount: 5,
  currency: 'USD',
  duration_unit: 'month',
  duration_value: 1,
  quota_reset_period: 'never',
  enabled: true,
  sort_order: 0,
  allow_balance_pay: true,
  allow_wallet_overflow: true,
  max_purchase_per_user: 0,
  total_amount: 0,
  allowed_groups: ['vip'],
  purchase_groups: ['default'],
}

let selfSubscriptions: unknown[] = []

beforeEach(() => {
  selfSubscriptions = []
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    const responses: Record<string, unknown> = {
      '/api/status': { business_plugins: ['subscription-enhancer'] },
      '/api/group': ['default', 'vip', 'pro'],
      '/api/subscription/plans': [{ plan }],
      '/api/subscription/self': {
        billing_preference: 'subscription_first',
        subscriptions: selfSubscriptions,
        all_subscriptions: selfSubscriptions,
      },
    }
    return { data: { success: true, data: responses[url] ?? [] } }
  })
})

function renderDrawer(row?: SubscriptionPlan) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SubscriptionsProvider>
        <SubscriptionsMutateDrawer
          open
          onOpenChange={() => {}}
          currentRow={row ? { plan: row } : undefined}
        />
      </SubscriptionsProvider>
    </QueryClientProvider>
  )
  return userEvent.setup()
}

describe('subscription group restrictions', () => {
  it('submits the groups chosen for a new plan', async () => {
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true } })
    const user = renderDrawer()

    await user.type(screen.getByLabelText('Plan Title'), 'New')
    await user.click(
      screen.getByRole('combobox', { name: 'Usable in all groups' })
    )
    await user.click(await screen.findByRole('option', { name: 'vip' }))
    await user.click(await screen.findByRole('option', { name: 'pro' }))
    await user.keyboard('{Escape}')
    await user.click(
      await screen.findByRole('button', { name: 'Save changes' })
    )

    await waitFor(() => expect(post).toHaveBeenCalled())
    expect(post.mock.calls[0][1]).toMatchObject({
      plan: { allowed_groups: ['vip', 'pro'], purchase_groups: [] },
    })
  })

  it('submits an empty list when an existing restriction is removed', async () => {
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const user = renderDrawer(plan)

    await user.click(
      await screen.findByRole('combobox', { name: 'Usable in all groups' })
    )
    await user.keyboard('{Backspace}{Escape}')
    await user.click(
      await screen.findByRole('button', { name: 'Save changes' })
    )

    await waitFor(() => expect(put).toHaveBeenCalled())
    expect(put.mock.calls[0][1]).toMatchObject({
      plan: { allowed_groups: [], purchase_groups: ['default'] },
    })
  })

  it('shows buyers the groups of a plan and of their own subscription', async () => {
    selfSubscriptions = [
      {
        subscription: {
          id: 1,
          user_id: 1,
          plan_id: 7,
          status: 'active',
          start_time: 0,
          end_time: Date.now() / 1000 + 86400,
          amount_total: 0,
          amount_used: 0,
          allowed_groups: ['pro'],
        },
      },
    ]
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SubscriptionPlansCard topupInfo={null} />
      </QueryClientProvider>
    )

    expect(await screen.findByText('Usable Groups: vip')).toBeInTheDocument()
    expect(screen.getByText('Usable Groups: pro')).toBeInTheDocument()
  })
})

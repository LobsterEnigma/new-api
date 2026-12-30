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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { expect, it, vi } from 'vitest'

import { Wallet } from '@/features/wallet'
import { api } from '@/lib/api'

import type { WalletOption } from '../layout'
import { WalletSettings } from '../WalletSettings'

it('imports without applying, saves the site layout and restores the original wallet while retaining settings', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  let saved: WalletOption | undefined
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    const resources: Record<string, unknown> = {
      '/api/option/': saved
        ? [{ key: 'WalletLayout', value: JSON.stringify(saved) }]
        : [],
      '/api/status': saved?.enabled ? { wallet_layout: saved.layout } : {},
      '/api/user/self': {
        quota: 1250000,
        used_quota: 1200,
        request_count: 124,
      },
      '/api/user/aff': 'example',
      '/api/user/topup/info': {
        enable_redemption: true,
        amount_options: [],
        pay_methods: [],
        discount: {},
      },
      '/api/subscription/self': { subscriptions: [], all_subscriptions: [] },
      '/api/subscription/plans': [
        {
          plan: {
            id: 1,
            title: 'Test plan',
            price_amount: 20,
            duration_unit: 'month',
            duration_value: 1,
          },
        },
      ],
    }
    const data = url.startsWith('/api/user/topup/self?')
      ? { total: 0, items: [] }
      : resources[url]
    return { data: { success: true, data } }
  })
  vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: 1 } })
  vi.spyOn(api, 'put').mockImplementation(async (_url, request) => {
    const option = request as { key: string; value: string }
    if (option.key === 'WalletLayout') saved = JSON.parse(option.value)
    return { data: { success: true } }
  })
  render(
    <QueryClientProvider client={client}>
      <WalletSettings />
      <Wallet />
    </QueryClientProvider>
  )
  const toggle = await screen.findByRole('switch', { name: 'Enhanced wallet' })
  const save = screen.getByRole('button', { name: 'Save changes' })
  expect(toggle).not.toBeChecked()
  expect(await screen.findByText('Test plan')).toBeVisible()
  const file = screen.getByLabelText('Import layout')
  fireEvent.change(file, { target: { files: [{ size: 5000 }] } })
  expect(await screen.findByText(/Invalid wallet layout/)).toHaveTextContent(
    'Invalid wallet layout'
  )
  expect(save).toBeDisabled()
  const layout = { version: 1, accent: 'indigo', first: 'subscriptions' }
  fireEvent.change(file, {
    target: { files: [{ size: 64, text: async () => JSON.stringify(layout) }] },
  })
  await waitFor(() =>
    expect(screen.getByRole('radio', { name: 'Indigo' })).toBeChecked()
  )
  expect(saved).toBeUndefined()
  fireEvent.click(toggle)
  fireEvent.click(save)
  const tab = await screen.findByRole('tab', { name: 'Subscriptions' })
  expect(tab).toHaveAttribute('aria-selected', 'true')
  expect(await screen.findByText('Test plan')).toBeVisible()
  fireEvent.click(screen.getByRole('tab', { name: 'Add Funds' }))
  expect(
    screen.getByPlaceholderText('Enter your redemption code')
  ).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Order History' }))
  expect(await screen.findByText('Billing History')).toBeVisible()
  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(toggle)
  fireEvent.click(save)
  await waitFor(() =>
    expect(screen.queryByRole('tab', { name: 'Subscriptions' })).toBeNull()
  )
  expect(await screen.findByText('Test plan')).toBeVisible()
  expect(saved).toEqual({ enabled: false, layout })
  client.clear()
})

it('keeps the draft available for retry when the server rejects a save', async () => {
  const error = vi.spyOn(toast, 'error')
  const client = new QueryClient()
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })
  vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: false, message: 'Settings unavailable' },
  })
  render(
    <QueryClientProvider client={client}>
      <WalletSettings />
    </QueryClientProvider>
  )
  const toggle = await screen.findByRole('switch', { name: 'Enhanced wallet' })
  fireEvent.click(toggle)
  const save = screen.getByRole('button', { name: 'Save changes' })
  fireEvent.click(save)
  await waitFor(() => expect(error).toHaveBeenCalled())
  expect(toggle).toBeChecked()
  expect(save).toBeEnabled()
  client.clear()
})

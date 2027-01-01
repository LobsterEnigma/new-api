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
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatTimestampToDate } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'

import { BusinessSettings } from '../BusinessSettings'
import { importManifest, readRegistry } from '../registry'
import { TopUpHistoryButton } from '../TopUpHistoryButton'

it('rejects unknown plugins, executable fields, auto-enable, duplicate IDs and unsupported versions', () => {
  for (const bad of [
    { id: 'custom', version: 1 },
    { id: 'gift', version: 1, script: 'run()' },
    { id: 'draw', version: 1, enabled: true },
    { id: 'draw', version: 2 },
  ]) {
    expect(importManifest(JSON.stringify(bad))).toBeNull()
  }
  const item = { id: 'draw', version: 1, enabled: true }
  expect(readRegistry(JSON.stringify([item, item]))).toBeNull()
})

it('imports disabled, enables independently and removes only the disabled plugin', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const gift = { id: 'gift', version: 1, enabled: true }
  let value = JSON.stringify([gift])
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: { success: true, data: [{ key: 'BusinessPlugins', value }] },
  }))
  vi.spyOn(api, 'put').mockImplementation(async (_url, request) => {
    value = (request as { value: string }).value
    return { data: { success: true } }
  })
  render(
    <QueryClientProvider client={client}>
      <BusinessSettings />
    </QueryClientProvider>
  )
  const input = await screen.findByLabelText('Import')
  const draw = { id: 'draw', version: 1 }
  fireEvent.change(input, {
    target: { files: [{ size: 40, text: async () => JSON.stringify(draw) }] },
  })
  const toggle = await screen.findByRole('switch', { name: 'Random draw' })
  expect(toggle).not.toBeChecked()
  expect(JSON.parse(value)).toEqual([gift, { ...draw, enabled: false }])
  fireEvent.click(toggle)
  await waitFor(() => expect(toggle).toBeChecked())
  expect(JSON.parse(value)).toEqual([gift, { ...draw, enabled: true }])
  fireEvent.click(toggle)
  fireEvent.click(await screen.findByRole('button', { name: 'Uninstall' }))
  await waitFor(() => expect(JSON.parse(value)).toEqual([gift]))
})

it('persists the maintenance model-call switch independently from maintenance mode', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  let value = JSON.stringify([
    { id: 'maintenance-mode', version: 1, enabled: true },
  ])
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: { success: true, data: [{ key: 'BusinessPlugins', value }] },
  }))
  vi.spyOn(api, 'put').mockImplementation(async (_url, request) => {
    value = (request as { value: string }).value
    return { data: { success: true } }
  })

  render(
    <QueryClientProvider client={client}>
      <BusinessSettings />
    </QueryClientProvider>
  )
  const modelCalls = await screen.findByRole('switch', {
    name: 'Allow model API calls',
  })
  expect(modelCalls).not.toBeChecked()

  fireEvent.click(modelCalls)

  await waitFor(() => expect(modelCalls).toBeChecked())
  expect(JSON.parse(value)).toEqual([
    {
      id: 'maintenance-mode',
      version: 1,
      enabled: true,
      allow_model_calls: true,
    },
  ])
})

it('only queries recharge orders on demand for administrators while the plugin is active', async () => {
  const client = new QueryClient()
  const enabled = { business_plugins: ['topup-history'] }
  const created = 1_767_530_400
  const completed = created + 3_600
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          {
            id: 8,
            user_id: 43,
            trade_no: 'order-paid',
            status: 'success',
            payment_method: 'stripe',
            amount: 10,
            credit_quota: 3_500_000,
            money: 19.25,
            create_time: created,
            complete_time: completed,
          },
          {
            id: 9,
            user_id: 44,
            trade_no: 'order-pending',
            status: 'pending',
            payment_method: 'alipay',
            amount: 14,
            credit_quota: 8_000_000,
            money: 38.5,
            create_time: created,
          },
        ],
        total: 2,
      },
    },
  })
  const store = useAuthStore.getState().auth
  store.setUser({ id: 1, username: 'operator', role: ROLE.USER })
  client.setQueryData(STATUS_QUERY_KEY, enabled)
  const view = render(
    <QueryClientProvider client={client}>
      <TopUpHistoryButton />
    </QueryClientProvider>
  )

  try {
    expect(
      screen.queryByRole('button', { name: 'User top-up records' })
    ).toBeNull()
    expect(get).not.toHaveBeenCalled()

    act(() => store.setUser({ id: 1, username: 'operator', role: ROLE.ADMIN }))
    client.setQueryData(STATUS_QUERY_KEY, { business_plugins: [] })
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'User top-up records' })
      ).toBeNull()
    })
    expect(get).not.toHaveBeenCalled()

    client.setQueryData(STATUS_QUERY_KEY, enabled)
    const button = await screen.findByRole('button', {
      name: 'User top-up records',
    })
    expect(get).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(await screen.findByText('order-paid')).toBeVisible()
    expect(screen.getByText('User ID: 43')).toBeVisible()
    expect(
      screen.getByText(`Completed · ${formatTimestampToDate(completed)}`)
    ).toBeVisible()
    expect(screen.getByText('19.25')).toBeVisible()
    const amountOptions = {
      digitsLarge: 2,
      digitsSmall: 2,
      abbreviate: false,
    }
    expect(
      screen.getByText(formatQuotaWithCurrency(3_500_000, amountOptions))
    ).toBeVisible()
    expect(
      screen.queryByText(formatQuotaWithCurrency(8_000_000, amountOptions))
    ).toBeNull()
    expect(get).toHaveBeenCalledWith('/api/user/topup?p=1&page_size=10')
    expect(screen.queryByRole('button', { name: 'Complete Order' })).toBeNull()
  } finally {
    view.unmount()
    store.reset()
    client.clear()
  }
})

it('lets administrators change and clear the annual review stop date', async () => {
  const client = new QueryClient()
  let date = '2027-02-01'
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: {
      success: true,
      data: [
        {
          key: 'BusinessPlugins',
          value: '[{"id":"year-review","enabled":true,"version":1}]',
        },
        { key: 'YearReviewStopDate', value: date },
      ],
    },
  }))
  const put = vi.spyOn(api, 'put').mockImplementation(async (_, body) => {
    date = (body as { value: string }).value
    return { data: { success: true } }
  })
  render(
    <QueryClientProvider client={client}>
      <BusinessSettings />
    </QueryClientProvider>
  )
  const field = await screen.findByLabelText('Stop showing on')
  expect(field).toHaveValue('2027-02-01')
  fireEvent.change(field, { target: { value: '2027-03-08' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'YearReviewStopDate',
      value: '2027-03-08',
    })
  )
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'No end date' })).toBeEnabled()
  )
  fireEvent.click(screen.getByRole('button', { name: 'No end date' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'YearReviewStopDate',
      value: '',
    })
  )
})

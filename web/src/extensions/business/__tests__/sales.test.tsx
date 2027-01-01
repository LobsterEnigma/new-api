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
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { ApiKeyGroupCombobox } from '@/features/keys/components/api-key-group-combobox'
import { SubscriptionPlansCard } from '@/features/wallet/components/subscription-plans-card'
import { api } from '@/lib/api'
import { formatTimestamp } from '@/lib/format'

import { GroupSaleBanner } from '../SalePrice'
import { GroupSalesContext } from '../sales'
import { SaleSettings } from '../SaleSettings'

const sale = {
  regular: 0.65,
  price: 0.45,
  starts: 1900000000,
  server_time: 1900000010,
  ends: 2000000000,
}

it('shows both rates and the deadline in the model square and group selector', async () => {
  const user = userEvent.setup()
  render(
    <>
      <GroupSaleBanner
        sales={{ X: sale, Y: { ...sale, server_time: sale.ends } }}
      />
      <GroupSalesContext.Provider value={new Map([['X', sale]])}>
        <ApiKeyGroupCombobox
          options={[{ label: 'X', value: 'X', ratio: 0.45 }]}
          value=''
          onValueChange={() => {}}
        />
      </GroupSalesContext.Provider>
    </>
  )
  expect(screen.getByText('0.65×').tagName).toBe('DEL')
  expect(screen.getByText('0.45x')).toBeVisible()
  expect(screen.queryByText('Y')).toBeNull()
  await user.click(screen.getByRole('combobox'))
  const option = within(await screen.findByRole('option'))
  expect(option.getByText('Limited offer')).toBeVisible()
  expect(option.getByText('0.45x')).toBeVisible()
  expect(
    option.getByText(`Ends at ${formatTimestamp(sale.ends)}`)
  ).toBeVisible()
})

it.each([false, true])(
  'checks out at the same discounted amount in wallet enhanced=%s',
  async (enhanced) => {
    const user = userEvent.setup()
    const record = {
      plan: {
        title: 'Pro',
        id: 7,
        price_amount: 10,
        duration_unit: 'day',
        duration_value: 30,
      },
      epay_cny: '10.00',
      sale: { price: 4.5, starts: sale.starts, ends: sale.ends },
      server_time: sale.server_time,
    }
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url === '/api/subscription/plans' ? [record] : {},
      },
    }))
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true } })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SubscriptionPlansCard
          enhanced={enhanced}
          userQuota={5000000}
          topupInfo={{
            enable_online_topup: true,
            enable_stripe_topup: false,
            pay_methods: [{ type: 'alipay', name: 'Alipay' }],
            min_topup: 1,
            stripe_min_topup: 1,
            amount_options: [],
            discount: {},
          }}
        />
      </QueryClientProvider>
    )
    expect(await screen.findByText('¥4.50')).toBeVisible()
    expect(screen.getByText('¥10.00').tagName).toBe('DEL')
    await user.click(screen.getByRole('button', { name: 'Subscribe Now' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('¥4.50')).toBeVisible()
    await user.click(dialog.getByRole('button', { name: 'Pay with Balance' }))
    expect(post).toHaveBeenCalledWith('/api/subscription/balance/pay', {
      plan_id: 7,
      expected_price: 4.5,
    })
  }
)

it('updates a group without overwriting other sales and confirms removal', async () => {
  const user = userEvent.setup()
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const options = [
    { key: 'GroupRatio', value: '{"X":0.65,"Y":1}' },
    {
      key: 'GroupSaleOffers',
      value: JSON.stringify({
        X: { price: 0.45, starts: sale.starts, ends: sale.ends },
        Y: { price: 0.5, starts: sale.starts, ends: sale.ends },
      }),
    },
  ]
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SaleSettings plans={false} options={options} disabled={false} />
    </QueryClientProvider>
  )
  await user.click(screen.getAllByRole('button', { name: 'Edit' })[0])
  const field = screen.getByLabelText(/Sale multiplier/)
  await user.clear(field)
  await user.type(field, '0.88')
  const save = screen.getByRole('button', { name: 'Save changes' })
  expect(save).toBeDisabled()
  await user.clear(field)
  await user.type(field, '0.4')
  await user.click(save)
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'GroupSaleOffers',
      value: options[1].value.replace('0.45', '0.4'),
    })
  )
  await user.click(screen.getAllByRole('button', { name: 'Remove' })[0])
  expect(put).toHaveBeenCalledTimes(1)
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Continue',
    })
  )
  await waitFor(() =>
    expect(put).toHaveBeenLastCalledWith('/api/option/', {
      key: 'GroupSaleOffers',
      value: JSON.stringify({
        Y: { price: 0.5, starts: sale.starts, ends: sale.ends },
      }),
    })
  )
})

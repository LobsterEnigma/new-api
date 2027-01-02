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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { PurchaseGiftSettings } from '../PurchaseGiftSettings'

const endpoint = '/api/purchase-gifts/admin'
const gift = {
  campaign: {
    id: 4,
    enabled: true,
    kind: 'topup',
    target_quota: 500_000,
    plan_id: 0,
    label: 'Welcome pack',
    description: '',
  },
  available_codes: 2,
  claimed_codes: 1,
  sold_out_orders: 0,
}

function renderSettings(campaigns = [gift]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { campaigns } },
  })
  render(
    <QueryClientProvider client={client}>
      <PurchaseGiftSettings disabled={false} />
    </QueryClientProvider>
  )
  return userEvent.setup()
}

it('creates a quota-triggered campaign and closes the form after save', async () => {
  const user = renderSettings([])
  const save = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: gift.campaign },
  })
  await user.click(
    await screen.findByRole('button', { name: 'Add purchase gift campaign' })
  )
  await user.type(screen.getByLabelText('Public label'), 'Welcome pack')
  await user.type(
    screen.getByLabelText('Exact credited quota units (legacy rule)'),
    '500000'
  )
  await user.click(screen.getByRole('button', { name: 'Save changes' }))

  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(save).toHaveBeenCalledWith(endpoint, {
    plugin_id: 'purchase-gifts',
    first_top_up_only: false,
    starts: 0,
    ends: 0,
    bonus_quota: 0,
    required_level: 0,
    ...gift.campaign,
    trigger: '',
    target_amount_cents: 0,
    id: 0,
    enabled: false,
  })
})

it('saves by actual payment amount and imports external CDKs entered with the campaign', async () => {
  const user = renderSettings([])
  const save = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: { ...gift.campaign, id: 9 } },
  })
  const importCodes = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { added: 2 } },
  })
  await user.click(
    await screen.findByRole('button', { name: 'Add purchase gift campaign' })
  )
  await user.type(screen.getByLabelText('Public label'), 'External license')
  await user.type(
    screen.getByLabelText('What the customer receives'),
    'A license for an external product'
  )
  await user.click(screen.getByRole('combobox', { name: 'Match top-up by' }))
  await user.click(
    await screen.findByRole('option', { name: 'Payment amount' })
  )
  await user.type(screen.getByLabelText('Exact payment amount'), '25.99')
  await user.type(screen.getByLabelText('CDK codes'), 'LICENSE-1\nLICENSE-2')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))

  await waitFor(() =>
    expect(importCodes).toHaveBeenCalledWith(`${endpoint}/9/codes`, {
      codes: ['LICENSE-1', 'LICENSE-2'],
    })
  )
  expect(save).toHaveBeenCalledWith(endpoint, {
    plugin_id: 'purchase-gifts',
    first_top_up_only: false,
    starts: 0,
    ends: 0,
    bonus_quota: 0,
    required_level: 0,
    id: 0,
    enabled: false,
    kind: 'topup',
    trigger: 'payment_amount',
    target_quota: 0,
    target_amount_cents: 2599,
    plan_id: 0,
    label: 'External license',
    description: 'A license for an external product',
  })
})

it('keeps code entry inside the import dialog and submits a trimmed unique inventory', async () => {
  const user = renderSettings()
  const importCodes = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { added: 2 } },
  })
  await user.click(
    await screen.findByRole('button', { name: 'Import gift codes' })
  )
  await user.click(screen.getByLabelText('Gift codes'))
  await user.paste('ONE-TEST\n TWO-TEST \nONE-TEST')
  await user.click(screen.getByRole('button', { name: 'Import' }))

  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(importCodes).toHaveBeenCalledWith(`${endpoint}/4/codes`, {
    codes: ['ONE-TEST', 'TWO-TEST'],
  })
  expect(screen.queryByText('ONE-TEST')).not.toBeInTheDocument()
})

it('requires confirmation to clear unused codes', async () => {
  const user = renderSettings()
  const remove = vi.spyOn(api, 'delete').mockResolvedValue({
    data: { success: true, data: { deleted: 2 } },
  })
  await user.click(
    await screen.findByRole('button', { name: 'Clear unused codes' })
  )
  const confirmation = await screen.findByRole('alertdialog')
  expect(remove).not.toHaveBeenCalled()
  await user.click(
    within(confirmation).getByRole('button', { name: 'Clear unused codes' })
  )

  await waitFor(() =>
    expect(remove).toHaveBeenCalledWith(`${endpoint}/4/codes`)
  )
})

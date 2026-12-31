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
import { formatTimestamp } from '@/lib/format'

import { BusinessSettings } from '../BusinessSettings'

const endpoint = '/api/user/quota-expiration'

function renderPlugin(enabled: boolean) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  let removed = false
  const remove = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url !== `${endpoint}/cancel`) throw new Error(`Unexpected POST ${url}`)
    removed = true
    return { data: { success: true, data: true } }
  })
  let registry = JSON.stringify([
    { id: 'quota-expiration', version: 1, enabled },
  ])
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/option/') {
      return {
        data: {
          success: true,
          data: [{ key: 'BusinessPlugins', value: registry }],
        },
      }
    }
    if (url.startsWith(`${endpoint}?user_id=`)) {
      const params = new URL(url, 'https://example.com').searchParams
      const second = params.has('after_id')
      const items =
        params.get('user_id') === '18' || removed
          ? []
          : [
              {
                id: second ? 12 : 11,
                trade_no: second ? 'second-order' : 'first-order',
                complete_time: 1700000000,
                quota_expires_at: second ? 2020000000 : 2000000000,
                quota_remaining: second ? 1000000 : 500000,
              },
            ]
      return {
        data: {
          success: true,
          data: {
            now: 1800000000,
            snapshot: { balance: 5000000, revision: 11 },
            items,
            has_more: items.length > 0 && !second,
          },
        },
      }
    }
    if (url === endpoint) {
      return {
        data: {
          success: true,
          data: {
            default_days: 30,
            overrides: [
              {
                user_id: 5,
                username: 'alice',
                days: 14,
                next_expiry: 2000000000,
              },
            ],
          },
        },
      }
    }
    if (url.startsWith('/api/user/search?')) {
      return {
        data: {
          success: true,
          data: { items: [{ id: 18, username: 'bob' }] },
        },
      }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
  const put = vi.spyOn(api, 'put').mockImplementation(async (url, body) => {
    if (url === `${endpoint}/balance`) {
      return { data: { success: true, data: true } }
    }
    if (url === '/api/option/') {
      registry = (body as { value: string }).value
      return { data: { success: true } }
    }
    if (url === endpoint) {
      return {
        data: {
          success: true,
          data: {
            default_days: 60,
            overrides: [{ user_id: 18, username: 'bob', days: 0 }],
          },
        },
      }
    }
    throw new Error(`Unexpected PUT ${url}`)
  })
  render(
    <QueryClientProvider client={client}>
      <BusinessSettings />
    </QueryClientProvider>
  )
  return { get, put, remove, user: userEvent.setup() }
}

it('loads expiration rules only while the plugin is enabled', async () => {
  const { get, user } = renderPlugin(false)
  const toggle = await screen.findByRole('switch', {
    name: 'Top-up quota expiration',
  })
  expect(toggle).not.toBeChecked()
  expect(get).not.toHaveBeenCalledWith(endpoint)
  expect(
    screen.queryByLabelText('Default validity (days)')
  ).not.toBeInTheDocument()

  await user.click(toggle)

  expect(await screen.findByLabelText('Default validity (days)')).toHaveValue(
    30
  )
  expect(get).toHaveBeenCalledWith(endpoint)
})

it('saves a global period and a user exemption after removing another exception', async () => {
  const { get, put, user } = renderPlugin(true)
  const defaultDays = await screen.findByLabelText('Default validity (days)')
  expect(screen.getByLabelText('Validity (days)')).toHaveValue(14)
  await user.clear(defaultDays)
  await user.type(defaultDays, '60')
  await user.click(
    screen.getByRole('button', { name: 'Remove exception for alice' })
  )

  const userPicker = screen.getByRole('combobox', {
    name: 'Add a user exception',
  })
  await user.type(userPicker, 'bob')
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      expect.stringContaining('/api/user/search?keyword=bob')
    )
  )
  await user.click(await screen.findByRole('option', { name: 'bob #18' }))
  expect(screen.getByLabelText('Validity (days)')).toHaveValue(60)
  const override = screen.getByLabelText('Validity (days)')
  await user.clear(override)
  await user.type(override, '0')

  const save = screen.getByRole('button', { name: 'Save changes' })
  await user.click(save)

  await waitFor(() => expect(save).toBeDisabled())
  expect(put).toHaveBeenCalledWith(endpoint, {
    default_days: 60,
    overrides: [{ user_id: 18, days: 0 }],
  })
  expect(screen.getByLabelText('Validity (days)')).toHaveValue(0)
})

it('rejects out-of-range expiration days before saving', async () => {
  const { put, user } = renderPlugin(true)
  const defaultDays = await screen.findByLabelText('Default validity (days)')
  await user.clear(defaultDays)
  await user.type(defaultDays, '36501')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))

  expect(
    await screen.findByText('Enter a whole number from 0 to 36,500.')
  ).toBeVisible()
  expect(defaultDays).toHaveAttribute('aria-invalid', 'true')
  expect(put).not.toHaveBeenCalled()
})

it('requires confirmation before applying an expiry to historical top-ups', async () => {
  const { user } = renderPlugin(true)
  const backfill = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { users: 3, orders: 8, quota_assigned: 1_000, quota_expired: 200 },
    },
  })
  await user.click(
    await screen.findByRole('button', {
      name: 'Set expiry for existing top-ups',
    })
  )
  await user.clear(screen.getByLabelText('Validity period (days)'))
  await user.type(screen.getByLabelText('Validity period (days)'), '365')
  await user.click(screen.getByRole('button', { name: 'Continue' }))

  const confirmation = await screen.findByRole('alertdialog')
  expect(backfill).not.toHaveBeenCalled()
  await user.click(
    within(confirmation).getByRole('button', { name: 'Apply expiry' })
  )
  await waitFor(() =>
    expect(backfill).toHaveBeenCalledWith(`${endpoint}/backfill`, {
      user_id: 0,
      days: 365,
    })
  )
})

it('shows the stored expiry and fetches each top-up without saving a draft rule', async () => {
  const { get, put, user } = renderPlugin(true)
  const days = await screen.findByLabelText('Validity (days)')
  await user.clear(days)
  await user.type(days, '365')
  expect(
    screen.getByText(`Next expiry · ${formatTimestamp(2000000000)}`)
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Expiry details' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(await dialog.findByText('#first-order')).toBeVisible()
  expect(dialog.getByText(formatTimestamp(2000000000))).toBeVisible()
  await user.click(dialog.getByRole('button', { name: 'Load more' }))
  expect(await dialog.findByText('#second-order')).toBeVisible()
  expect(get).toHaveBeenCalledWith(
    `${endpoint}?user_id=5&after_time=2000000000&after_id=11`
  )
  expect(dialog.getAllByText('Credit remaining')).toHaveLength(2)
  expect(dialog.queryByRole('button', { name: 'Load more' })).toBeNull()
  expect(put).not.toHaveBeenCalled()
})

it('looks up a user without adding an exception and shows an empty schedule', async () => {
  const { user, put } = renderPlugin(true)
  const picker = await screen.findByRole('combobox', {
    name: 'Find expiry details for any user',
  })
  await user.type(picker, 'bob')
  await user.click(await screen.findByRole('option', { name: 'bob #18' }))
  expect(
    await screen.findByText('No remaining credit with an expiry date.')
  ).toBeVisible()
  expect(put).not.toHaveBeenCalled()
})

it('sets a date for the current balance without needing an order or a rule', async () => {
  const { user, put } = renderPlugin(true)
  const picker = await screen.findByRole('combobox', {
    name: 'Find expiry details for any user',
  })
  await user.type(picker, 'bob')
  await user.click(await screen.findByRole('option', { name: 'bob #18' }))
  const date = await screen.findByLabelText('Expires at')
  const apply = screen.getByRole('button', { name: 'Set balance expiry' })
  expect(apply).toBeDisabled()
  await user.type(date, '2032-05-20')
  await user.click(apply)
  const confirm = within(await screen.findByRole('alertdialog'))
  expect(put).not.toHaveBeenCalled()
  await user.click(confirm.getByRole('button', { name: 'Apply expiry' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(`${endpoint}/balance`, {
      user_id: 18,
      amount: 5000000,
      expires_at: new Date(2032, 4, 21).getTime() / 1000,
      expected: { balance: 5000000, revision: 11 },
    })
  )
})

it('removes only the confirmed expiry and reloads the schedule', async () => {
  const { user, remove } = renderPlugin(true)
  await user.click(
    await screen.findByRole('button', { name: 'Expiry details' })
  )
  const dialog = within(await screen.findByRole('dialog'))
  await user.click(await dialog.findByRole('button', { name: 'Remove expiry' }))
  const confirmation = within(await screen.findByRole('alertdialog'))
  expect(confirmation.getByText('#first-order')).toBeVisible()
  await user.click(confirmation.getByRole('button', { name: 'Back' }))
  expect(remove).not.toHaveBeenCalled()
  await user.click(await dialog.findByRole('button', { name: 'Remove expiry' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Remove expiry',
    })
  )
  expect(remove).toHaveBeenCalledWith(`${endpoint}/cancel`, {
    user_id: 5,
    id: 11,
    quota_remaining: 500000,
    quota_expires_at: 2000000000,
  })
  expect(
    await dialog.findByText('No remaining credit with an expiry date.')
  ).toBeVisible()
})

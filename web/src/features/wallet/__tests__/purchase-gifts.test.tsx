/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or (at your
option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { Wallet } from '..'

const account = { id: 17, username: 'alex', role: 1 }
const otherAccount = { id: 18, username: 'marin', role: 1 }

afterEach(() => {
  cleanup()
  useAuthStore.getState().auth.reset('idle')
  localStorage.clear()
})

function showWallet(enabled: boolean, { hasClaims = false } = {}) {
  useAuthStore.getState().auth.setUser(account)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const responses: Record<string, unknown> = {
    '/api/status': { business_plugins: enabled ? ['purchase-gifts'] : [] },
    '/api/user/self': account,
    '/api/user/topup/info': { enable_online_topup: true, min_topup: 1 },
    '/api/user/aff': '',
    '/api/user/topup/self?p=1&page_size=10': { items: [], total: 0 },
    '/api/subscription/self': {},
    '/api/subscription/plans': [
      { plan: { id: 2, title: 'Starter', price_amount: 4 } },
      { plan: { id: 3, title: 'Studio', price_amount: 8 } },
    ],
    '/api/purchase-gifts/public': {
      offers: [
        {
          id: 1,
          kind: 'topup',
          trigger: '',
          target_quota: 2000001,
          label: 'Theme pack',
          description: 'One code per qualifying order',
        },
        {
          id: 2,
          kind: 'subscription',
          trigger: '',
          plan_id: 3,
          label: 'Template pack',
          description: 'Includes the studio templates',
        },
      ],
    },
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/purchase-gifts/self?summary=1') {
      return {
        data: {
          success: true,
          data: {
            has_claims:
              hasClaims && useAuthStore.getState().auth.user?.id === account.id,
          },
        },
      }
    }
    if (url === '/api/purchase-gifts/self') {
      const viewer = useAuthStore.getState().auth.user?.id
      return {
        data: {
          success: true,
          data: {
            items:
              hasClaims && viewer === account.id
                ? [
                    {
                      id: 13,
                      label: 'Theme pack',
                      description: 'One code per qualifying order',
                      code: 'THEMES-ALEX-12B',
                      created_at: 1_767_225_600,
                      order_ref: 'top-up-X90',
                    },
                  ]
                : [],
          },
        },
      }
    }
    if (!(url in responses)) throw new Error(`Unexpected GET ${url}`)
    return { data: { success: true, data: responses[url] } }
  })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { message: 'success', data: '1.00' },
  })
  render(
    <QueryClientProvider client={client}>
      <Wallet />
    </QueryClientProvider>
  )
  return { get, user: userEvent.setup() }
}

it('shows the exact top-up threshold and only advertises the matching plan', async () => {
  const { get } = showWallet(true)

  expect(await screen.findByText('Theme pack')).toBeVisible()
  expect(
    screen.getByText(
      'For a completed top-up that credits exactly 2,000,001 quota units.'
    )
  ).toBeVisible()
  expect(await screen.findByText('Template pack')).toBeVisible()
  expect(screen.getByText('For the Studio subscription plan.')).toBeVisible()
  expect(screen.queryByText('For the Starter subscription plan.')).toBeNull()
  expect(
    get.mock.calls.some(([url]) => url === '/api/purchase-gifts/self')
  ).toBe(false)
})

it('looks up the signed-in user’s codes on open and removes the previous user’s code after an account change', async () => {
  const { user } = showWallet(true, { hasClaims: true })
  const entry = await screen.findByRole('button', { name: 'My gift codes' })
  await user.click(entry)

  const dialog = await screen.findByRole('dialog', {
    name: 'My purchase gift codes',
  })
  const code = await within(dialog).findByText('THEMES-ALEX-12B')
  expect(code).toBeVisible()
  expect(within(dialog).getByText('Order: top-up-X90')).toBeVisible()
  const copy = within(dialog).getByRole('button', { name: 'Copy gift code' })
  await user.click(copy)
  expect(await navigator.clipboard.readText()).toBe('THEMES-ALEX-12B')

  act(() => useAuthStore.getState().auth.setUser(otherAccount))

  expect(
    await within(dialog).findByText('No purchase gift codes yet')
  ).toBeVisible()
  expect(screen.queryByText('THEMES-ALEX-12B')).toBeNull()
})

it('keeps the original wallet for accounts without issued codes when the plugin is off', async () => {
  const { get } = showWallet(false)
  await screen.findByText('Add Funds')
  await screen.findByText('Studio')

  expect(screen.queryByRole('button', { name: 'My gift codes' })).toBeNull()
  expect(screen.queryByRole('region', { name: 'Purchase gifts' })).toBeNull()
  expect(get.mock.calls.map(([url]) => url)).toContain(
    '/api/purchase-gifts/self?summary=1'
  )
  expect(get.mock.calls.map(([url]) => url)).not.toContain(
    '/api/purchase-gifts/self'
  )
  expect(get.mock.calls.map(([url]) => url)).not.toContain(
    '/api/purchase-gifts/public'
  )
})

it('keeps previously issued codes available after the plugin is disabled', async () => {
  const { get, user } = showWallet(false, { hasClaims: true })

  const entry = await screen.findByRole('button', { name: 'My gift codes' })
  expect(screen.queryByRole('region', { name: 'Purchase gifts' })).toBeNull()
  expect(get.mock.calls.map(([url]) => url)).not.toContain(
    '/api/purchase-gifts/self'
  )

  await user.click(entry)

  expect(await screen.findByText('THEMES-ALEX-12B')).toBeVisible()
})

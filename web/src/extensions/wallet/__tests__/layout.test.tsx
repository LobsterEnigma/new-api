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
import { fireEvent, render, screen } from '@testing-library/react'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { beforeAll, expect, it, vi } from 'vitest'

import { defaultLayout, parseLayout } from '../layout'
import EnhancedWallet from '../WalletLayout'

const i18n = createInstance()
beforeAll(async () => {
  await i18n
    .use(initReactI18next)
    .init({ lng: 'en', resources: { en: { translation: {} } } })
})

it('rejects malformed, unsupported and executable layout fields', () => {
  for (const text of [
    '{',
    null,
    'x'.repeat(4097),
    JSON.stringify({ ...defaultLayout, version: 2 }),
    JSON.stringify({ ...defaultLayout, script: 'remote' }),
    JSON.stringify({ ...defaultLayout, accent: 'unknown' }),
  ]) {
    expect(parseLayout(text)).toBeNull()
  }
  expect(parseLayout(JSON.stringify(defaultLayout))).toEqual(defaultLayout)
})

it('preserves a recharge draft across tabs and exposes order history', async () => {
  const history = vi.fn()
  render(
    <I18nextProvider i18n={i18n}>
      <EnhancedWallet
        user={{
          quota: 0,
          used_quota: 0,
          request_count: 1234,
          membership: {
            rank: 0,
            recharge: 25,
            spend: 24,
            recharge_days: 180,
            spend_days: 90,
            next: {
              name: 'Silver',
              recharge: 50,
              spend: 20,
              either: false,
              discounts: { Codex: 5 },
            },
          },
        }}
        loading={false}
        layout={defaultLayout}
        funds={<textarea aria-label='draft' />}
        subscriptions='Plans'
        referrals='Refer'
        available
        openHistory={history}
      />
    </I18nextProvider>
  )
  expect(screen.getByText('1,234')).toBeVisible()
  expect(screen.getByText(/Silver/)).toBeVisible()
  expect(screen.getByText('Codex −5%')).toBeVisible()
  expect(screen.getByText('$25.00 more to qualify')).toBeVisible()
  expect(screen.getByText('Met')).toBeVisible()
  expect(screen.getByText('Both targets required')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Hide' }))
  expect(screen.queryByText(/25\.00/)).toBeNull()
  expect(screen.queryByText('1,234')).toBeNull()
  expect(screen.getAllByText('••••')).toHaveLength(3)
  fireEvent.click(screen.getByRole('button', { name: 'Show' }))
  expect(screen.getByText('1,234')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Order History' }))
  expect(history).toHaveBeenCalledOnce()
  fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'abc' } })
  fireEvent.click(screen.getByRole('tab', { name: 'Subscriptions' }))
  expect(await screen.findByText('Plans')).toBeVisible()
  fireEvent.click(screen.getByRole('tab', { name: 'Add Funds' }))
  expect(screen.getByLabelText('draft')).toHaveValue('abc')
})

it('opens funds when a subscriptions-first layout has no plans', () => {
  render(
    <I18nextProvider i18n={i18n}>
      <EnhancedWallet
        user={null}
        loading={false}
        layout={{ ...defaultLayout, first: 'subscriptions' }}
        funds='Recharge'
        subscriptions={null}
        referrals='Refer'
        available={false}
        openHistory={vi.fn()}
      />
    </I18nextProvider>
  )
  expect(screen.queryByRole('tab', { name: 'Subscriptions' })).toBeNull()
  expect(screen.getByText('Recharge')).toBeVisible()
})

it('restores the original wallet when disabled or given an incompatible layout', async () => {
  const { WalletExtension } = await import('../WalletExtension')
  const wallet = (config: unknown) => (
    <WalletExtension
      config={config}
      user={null}
      loading={false}
      funds='Recharge'
      subscriptions={null}
      referrals='Refer'
      available={false}
      openHistory={vi.fn()}
    >
      Original
    </WalletExtension>
  )
  const page = render(wallet(null))
  expect(screen.getByText('Original')).toBeVisible()
  page.rerender(wallet(JSON.stringify(defaultLayout)))
  expect(await screen.findByRole('tab', { name: 'Add Funds' })).toBeVisible()
  page.rerender(wallet('{"version":2}'))
  expect(screen.getByText('Original')).toBeVisible()
  page.rerender(wallet(JSON.stringify(defaultLayout)))
  expect(await screen.findByRole('tab', { name: 'Add Funds' })).toBeVisible()
  page.rerender(wallet(''))
  expect(screen.getByText('Original')).toBeVisible()
})

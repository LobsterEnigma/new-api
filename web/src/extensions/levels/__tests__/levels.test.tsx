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
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { LevelCard } from '../LevelCard'
import { LevelSettings } from '../LevelSettings'

it('previews and persists independent windows, qualification and overrides', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  let saved = ''
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: {
      success: true,
      data: [
        { key: 'GroupRatio', value: '{"X":0.65,"Y":1}' },
        { key: 'UserLevelPolicy', value: saved },
      ],
    },
  }))
  vi.spyOn(api, 'put').mockImplementation(async (_, body) => {
    saved = (body as { value: string }).value
    return { data: { success: true } }
  })
  render(
    <QueryClientProvider client={client}>
      <LevelSettings />
    </QueryClientProvider>
  )
  fireEvent.click(await screen.findByRole('switch', { name: 'User levels' }))
  const add = screen.getByText('Add level')
  const save = screen.getByText('Save changes')
  fireEvent.click(add)
  expect(save).toBeDisabled()
  const change = (name: string, value: string, index = 0) =>
    fireEvent.change(screen.getAllByLabelText(name)[index], {
      target: { value },
    })
  change('Spend window (days)', '7')
  change('Credited top-ups', '12')
  change('Net spend', '8')
  change('All groups · discount (%)', '5')
  change('Credited top-ups', '12', 1)
  expect(screen.getByText('Standard rate')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('switch', { name: 'Meet all thresholds' }))
  const user = userEvent.setup()
  await user.click(screen.getByRole('combobox'))
  await user.click(await screen.findByRole('option', { name: 'X' }))
  change('X (%)', '10')
  expect(screen.getByText('0.65 × 90% → 0.585')).toBeInTheDocument()
  fireEvent.click(add)
  change('Net spend', '20', 1)
  change('X (%)', '9', 1)
  expect(screen.getByRole('alert')).toHaveTextContent('Higher levels')
  expect(save).toBeDisabled()
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[2])
  fireEvent.click(save)
  await waitFor(() => expect(saved).not.toBe(''))
  expect(JSON.parse(saved)).toEqual({
    enabled: true,
    recharge_days: 30,
    spend_days: 7,
    levels: [
      {
        name: 'VIP 1',
        recharge: 12,
        spend: 8,
        either: true,
        discount: 5,
        groups: { X: 10 },
      },
    ],
  })
})

it('shows personal progress and removes it when disabled', () => {
  const { rerender, container } = render(
    <LevelCard
      membership={{
        rank: 1,
        name: 'Silver',
        recharge: 12,
        spend: 4,
        recharge_days: 30,
        spend_days: 7,
        discounts: { X: 10 },
        next: { name: 'Gold', recharge: 12, spend: 8, either: false },
      }}
    />
  )
  expect(screen.getByText(/Silver/)).toBeInTheDocument()
  expect(screen.getByText(/Gold/)).toBeInTheDocument()
  expect(screen.getByText('X · −10%')).toBeInTheDocument()
  expect(screen.getByText('$4.00 / $8.00')).toBeInTheDocument()
  rerender(<LevelCard />)
  expect(container).toBeEmptyDOMElement()
})

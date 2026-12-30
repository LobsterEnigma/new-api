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
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { BusinessSettings } from '../BusinessSettings'
import { importManifest, readRegistry } from '../registry'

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

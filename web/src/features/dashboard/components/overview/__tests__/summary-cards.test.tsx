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
import {
  createRootRoute,
  createRouter,
  createMemoryHistory,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { ReadingOverview } from '@/extensions/business/ReadingOverview'
import type { UsageRange } from '@/features/dashboard/types'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { SummaryCards } from '../summary-cards'

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})
async function renderSummary() {
  useAuthStore.getState().auth.setUser({
    id: 4,
    username: 'operator',
    role: 10,
    quota: 1500000,
    used_quota: 2000000,
    request_count: 421,
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: SummaryCards }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

afterEach(() => {
  client.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
})

it('the overview separates personal hourly usage from lifetime account totals', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (_url, config) => {
    const range = config?.params as UsageRange
    return {
      data: {
        success: true,
        data: [
          {
            created_at: range.start_timestamp,
            quota: 500000,
            count: 20,
            token_used: 250,
            cache_read_tokens: 111,
            input_tokens: 200,
            cache_rate_read_tokens: 111,
          },
          {
            created_at: range.start_timestamp + 3600,
            quota: 500000,
            count: 10,
            token_used: 100,
            cache_creation_tokens: 19,
            input_tokens: 100,
            cache_rate_read_tokens: 0,
          },
        ],
      },
    }
  })
  await renderSummary()
  expect(await screen.findByText('350')).toBeVisible()
  expect(screen.getByText('30')).toBeVisible()
  expect(screen.getByText('111')).toBeVisible()
  expect(screen.getByText('37%')).toBeVisible()
  expect(screen.getByText('19')).toBeVisible()
  expect(screen.getByText('Historical Usage')).toBeVisible()
  expect(screen.getByText('421')).toBeVisible()
  const request = vi
    .mocked(api.get)
    .mock.calls.find(([url]) => url === '/api/data/self')
  const range = request?.[1]?.params as UsageRange
  expect(range.start_timestamp).toBe(
    Math.floor(range.end_timestamp / 3600) * 3600 - 23 * 3600
  )
  expect(range.end_timestamp).toBeLessThanOrEqual(Math.floor(Date.now() / 1000))
})

it('preserves lifetime totals and withholds balance projections until the report succeeds', async () => {
  vi.spyOn(api, 'get')
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce({ data: { success: true, data: [] } })
  await renderSummary()
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(screen.getByText('421')).toBeVisible()
  expect(screen.queryByText('Healthy')).not.toBeInTheDocument()
  expect(screen.queryByText('No recent usage')).not.toBeInTheDocument()
  await userEvent.click(retry)
  expect(await screen.findByText('No recent usage')).toBeVisible()
})

it('compares only today’s Beijing usage with plays and distinguishes empty and unavailable data', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { business_plugins: [] } },
  })
  const start = Date.parse('2026-12-31T16:00:00Z') / 1000
  const rows = [
    { created_at: start - 3600, token_used: 90000 },
    { created_at: start, token_used: 37000, cache_read_tokens: 25000 },
    { created_at: start, token_used: 800 },
  ]
  const view = (data: typeof rows, failed = false) => (
    <QueryClientProvider client={client}>
      <ReadingOverview rows={data} now={start} failed={failed} />
    </QueryClientProvider>
  )
  const { rerender } = render(view(rows))
  expect(screen.getByText('About 94% of Hamlet.')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Switch book' }))
  expect(
    screen.getByText('Enough to read Macbeth about 1.67 times.')
  ).toBeVisible()
  rerender(view([]))
  expect(
    screen.getByText('Your first page of the day is waiting.')
  ).toBeVisible()
  rerender(view([], true))
  expect(screen.getByText('Loading failed')).toBeVisible()
  expect(
    screen.queryByText('Your first page of the day is waiting.')
  ).not.toBeInTheDocument()
})

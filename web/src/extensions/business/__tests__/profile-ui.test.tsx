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
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Profile } from '@/features/profile'
import { useProfile } from '@/features/profile/hooks'
import type { UserProfile } from '@/features/profile/types'
import { useStatus } from '@/hooks/use-status'
import { api } from '@/lib/api'

import { YearReview } from '../YearReview'

vi.mock('@tanstack/react-router', () => ({
  Link: () => <a href='/wallet'>Wallet</a>,
}))

vi.mock('@/hooks/use-status', () => ({
  useStatus: vi.fn(),
}))

vi.mock('@/features/profile/hooks', () => ({
  useProfile: vi.fn(),
}))

vi.mock('@/features/profile/components/tabs/notification-tab', () => ({
  NotificationTab: () => <p>Notification settings</p>,
}))

vi.mock('@/features/profile/components/language-preferences-card', () => ({
  LanguagePreferencesCard: () => <p>Language preferences</p>,
}))

vi.mock('@/features/profile/components/sidebar-modules-card', () => ({
  SidebarModulesCard: () => <p>Sidebar preferences</p>,
}))

vi.mock('@/features/profile/components/checkin-calendar-card', () => ({
  CheckinCalendarCard: () => <p>Check-in calendar</p>,
}))

vi.mock('@/features/profile/components/profile-settings-card', () => ({
  ProfileSettingsCard: () => <p>Standard profile settings</p>,
}))

const profile: UserProfile = {
  membership: {
    rank: 1,
    name: 'Silver',
    recharge: 25,
    spend: 0,
    recharge_days: 30,
    spend_days: 30,
  },
  id: 42,
  username: 'preview_user',
  display_name: 'Preview User',
  role: 1,
  email: 'preview@example.com',
  group: 'default',
  quota: 500000,
  used_quota: 250000,
  request_count: 12,
  status: 1,
  aff_count: 0,
  aff_quota: 0,
  aff_history_quota: 0,
  created_time: 0,
}

beforeEach(() => {
  vi.mocked(useProfile).mockReturnValue({
    profile,
    loading: false,
    updating: false,
    fetchProfile: vi.fn(),
    refreshProfile: vi.fn(),
    updateProfile: vi.fn(),
    updateSettings: vi.fn(),
  })
})

describe('switchable profile screen', () => {
  it.each(
    [[], ['profile-ui'], ['year-review'], ['year-review', 'profile-ui']].map(
      (plugins) => ({ plugins })
    )
  )('gates the annual review independently with $plugins', ({ plugins }) => {
    vi.mocked(useStatus).mockReturnValue({
      status: { business_plugins: plugins },
      loading: false,
      error: null,
    } as ReturnType<typeof useStatus>)
    render(<Profile />)
    expect(screen.queryByText(/Silver/)).toBeNull()
    const entry = screen.queryByRole('button', { name: /Year in review/ })
    expect(!!entry).toBe(plugins.includes('year-review'))
  })
  it('shows redesigned account details and navigable settings when enabled', async () => {
    vi.mocked(useStatus).mockReturnValue({
      status: { business_plugins: ['profile-ui'] },
      loading: false,
      error: null,
    } as ReturnType<typeof useStatus>)

    render(<Profile />)

    expect(
      screen.getByRole('heading', { name: 'Personal profile' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'Account details' })
    ).toBeInTheDocument()
    expect(screen.getByText('preview@example.com')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'Usage and balance' })
    ).toBeInTheDocument()

    const accountTab = screen.getByRole('tab', { name: 'Account' })
    const notificationsTab = screen.getByRole('tab', { name: 'Notifications' })
    const user = userEvent.setup()
    await user.click(accountTab)
    await user.keyboard('{ArrowRight}')

    expect(notificationsTab).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(notificationsTab).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(notificationsTab)

    expect(notificationsTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Notification settings')).toBeInTheDocument()

    const preferencesTab = screen.getByRole('tab', { name: 'Preferences' })
    fireEvent.click(preferencesTab)

    expect(preferencesTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Language preferences')).toBeInTheDocument()
    expect(screen.getByText('Sidebar preferences')).toBeInTheDocument()
  })

  it('adds the check-in section only when the site enables check-in', () => {
    vi.mocked(useStatus).mockReturnValue({
      status: { business_plugins: ['profile-ui'], checkin_enabled: true },
      loading: false,
      error: null,
    } as ReturnType<typeof useStatus>)

    render(<Profile />)

    const checkinTab = screen.getByRole('tab', { name: 'Check-in' })
    fireEvent.click(checkinTab)

    expect(checkinTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Check-in calendar')).toBeInTheDocument()
  })

  it('shows a compact copyable user ID in the identity card', async () => {
    vi.mocked(useStatus).mockReturnValue({
      status: { business_plugins: ['profile-ui'] },
      loading: false,
      error: null,
    } as ReturnType<typeof useStatus>)
    const user = userEvent.setup()

    render(<Profile />)

    const overview = screen.getByRole('region', { name: 'Account overview' })
    expect(within(overview).getByText(String(profile.id))).toBeVisible()
    await user.click(
      within(overview).getByRole('button', { name: 'Copy User ID' })
    )

    expect(await navigator.clipboard.readText()).toBe(String(profile.id))
    expect(
      within(overview).getByRole('button', { name: 'Copied' })
    ).toBeVisible()
  })

  it('keeps the standard profile when the plugin is disabled', () => {
    vi.mocked(useStatus).mockReturnValue({
      status: { business_plugins: [] },
      loading: false,
      error: null,
    } as ReturnType<typeof useStatus>)

    render(<Profile />)

    expect(
      screen.queryByRole('heading', { name: 'Personal profile' })
    ).toBeNull()
    expect(
      screen.getByRole('heading', { name: 'Preview User' })
    ).toBeInTheDocument()
    expect(screen.getByText('Standard profile settings')).toBeInTheDocument()
  })
})

it('stops the soundtrack and hides the open review at the cutoff', async () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
  const cutoff = Math.floor(Date.now() / 1000) + 3600
  vi.mocked(useStatus).mockReturnValue({
    status: { business_plugins: ['year-review'], year_review_stop: cutoff },
    loading: false,
    error: null,
  } as ReturnType<typeof useStatus>)
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        year: 2026,
        requests: 1,
        tokens: 100,
        active_days: 1,
        model_count: 1,
        streak: 1,
        favorites: [],
        monthly: [100],
      },
    },
  })
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  const pause = vi
    .spyOn(HTMLMediaElement.prototype, 'pause')
    .mockImplementation(() => {})
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <YearReview />
    </QueryClientProvider>
  )
  expect(play).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /Year in review/ }))
  await screen.findByText('Total tokens')
  expect(within(screen.getByRole('dialog')).getByText('KING API')).toBeTruthy()
  expect(play).toHaveBeenCalled()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(cutoff * 1000)
  try {
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button', { name: /Year in review/ })).toBeNull()
    expect(pause).toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
    clock.mockRestore()
    pause.mockRestore()
    play.mockRestore()
    client.clear()
  }
})

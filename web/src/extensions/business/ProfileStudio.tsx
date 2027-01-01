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
import { Bell, CalendarDays, LayoutPanelLeft, UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Main } from '@/components/layout'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { YearReview } from '@/extensions/business/YearReview'
import { LevelCard } from '@/extensions/levels/LevelCard'
import { CheckinCalendarCard } from '@/features/profile/components/checkin-calendar-card'
import { LanguagePreferencesCard } from '@/features/profile/components/language-preferences-card'
import { SidebarModulesCard } from '@/features/profile/components/sidebar-modules-card'
import { NotificationTab } from '@/features/profile/components/tabs/notification-tab'
import { useProfile } from '@/features/profile/hooks'
import { useStatus } from '@/hooks/use-status'
import { useAuthStore } from '@/stores/auth-store'

import { ProfileOverview } from './ProfileOverview'

const panelClassName =
  'min-w-0 pt-6 focus-visible:outline focus-visible:outline-offset-4 sm:pt-8'

export function ProfileStudio() {
  const { t } = useTranslation()
  const { profile, loading, fetchProfile, refreshProfile } = useProfile()
  const { status } = useStatus()
  const canConfigureSidebar = useAuthStore(
    (state) => state.auth.user?.permissions?.sidebar_settings !== false
  )
  const checkinEnabled = status?.checkin_enabled === true
  const turnstileSiteKey = status?.turnstile_site_key || ''

  return (
    <Main>
      <div className='min-h-0 flex-1 overflow-auto px-4 py-7 sm:px-8 sm:py-10 lg:px-12'>
        <div className='mx-auto w-full max-w-[68rem]'>
          <YearReview />
          <LevelCard membership={profile?.membership} />
          <header className='mb-6 sm:mb-9'>
            <h1 className='text-3xl font-semibold tracking-[-0.045em] sm:text-5xl'>
              {t('Personal profile')}
            </h1>
            <p className='text-muted-foreground mt-2 text-sm sm:mt-3 sm:text-base'>
              {t('Your account, preferences and activity in one place.')}
            </p>
          </header>
          {loading && (
            <div role='status' className='space-y-6'>
              <span className='sr-only'>{t('Loading...')}</span>
              <Skeleton className='h-10 w-80 max-w-full' />
              <Skeleton className='h-40 w-full' />
            </div>
          )}
          {!loading && !profile && (
            <ErrorState
              title={t('Failed to load profile')}
              onRetry={() => void fetchProfile()}
            />
          )}
          {!loading && profile && (
            <Tabs defaultValue='account' className='gap-0'>
              <TabsList
                variant='line'
                aria-label={t('Personal profile')}
                className='h-auto min-h-11 w-full justify-start gap-x-4 overflow-x-auto rounded-none border-b px-1 py-1.5 sm:gap-x-7'
              >
                <TabsTrigger
                  value='account'
                  className='h-9 flex-none gap-2 px-2'
                >
                  <UserRound aria-hidden='true' />
                  {t('Account')}
                </TabsTrigger>
                <TabsTrigger
                  value='notifications'
                  className='h-9 flex-none gap-2 px-2'
                >
                  <Bell aria-hidden='true' />
                  {t('Notifications')}
                </TabsTrigger>
                <TabsTrigger
                  value='preferences'
                  className='h-9 flex-none gap-2 px-2'
                >
                  <LayoutPanelLeft aria-hidden='true' />
                  {t('Preferences')}
                </TabsTrigger>
                {checkinEnabled && (
                  <TabsTrigger
                    value='checkin'
                    className='h-9 flex-none gap-2 px-2'
                  >
                    <CalendarDays aria-hidden='true' />
                    {t('Check-in')}
                  </TabsTrigger>
                )}
              </TabsList>
              <TabsContent value='account' className={panelClassName}>
                <ProfileOverview profile={profile} />
              </TabsContent>
              <TabsContent
                value='notifications'
                keepMounted
                className={`${panelClassName} max-w-2xl`}
              >
                <div className='mb-6 space-y-1 border-b pb-5'>
                  <h2 className='text-2xl font-semibold tracking-tight'>
                    {t('Notifications')}
                  </h2>
                  <p className='text-muted-foreground text-sm'>
                    {t('Choose how account updates reach you.')}
                  </p>
                </div>
                <NotificationTab
                  profile={profile}
                  onUpdate={refreshProfile}
                  quotaRemindEnabled={status?.quota_remind_enabled !== false}
                  quotaRemindThreshold={status?.quota_remind_threshold ?? 0}
                />
              </TabsContent>
              <TabsContent
                value='preferences'
                className={`${panelClassName} max-w-2xl space-y-5`}
              >
                <LanguagePreferencesCard
                  profile={profile}
                  onProfileUpdate={refreshProfile}
                />
                {canConfigureSidebar && <SidebarModulesCard />}
              </TabsContent>
              {checkinEnabled && (
                <TabsContent
                  value='checkin'
                  className={`${panelClassName} max-w-xl`}
                >
                  <CheckinCalendarCard
                    checkinEnabled
                    turnstileEnabled={Boolean(
                      status?.turnstile_check && turnstileSiteKey
                    )}
                    turnstileSiteKey={turnstileSiteKey}
                  />
                </TabsContent>
              )}
            </Tabs>
          )}
        </div>
      </div>
    </Main>
  )
}

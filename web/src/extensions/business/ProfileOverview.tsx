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
import { Link } from '@tanstack/react-router'
import { ArrowUpRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { StatusBadge } from '@/components/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { getDisplayName, getUserInitials } from '@/features/profile/lib'
import type { UserProfile } from '@/features/profile/types'
import { USER_STATUSES } from '@/features/users/constants'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber, formatQuota } from '@/lib/format'
import { getRoleLabel } from '@/lib/roles'

export function ProfileOverview(props: { profile: UserProfile }) {
  const { t, i18n } = useTranslation()
  const profile = props.profile
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const displayName = getDisplayName(profile)
  const accountStatus =
    USER_STATUSES[profile.status as keyof typeof USER_STATUSES]

  return (
    <>
      <section
        aria-label={t('Account overview')}
        className='relative isolate flex min-h-36 items-center overflow-hidden rounded-[1.5rem] border border-[#486050] bg-[#162e26] px-5 py-6 text-[#f5f4e9] shadow-[0_14px_34px_-25px_#142e24] sm:min-h-44 sm:px-9 sm:py-8 dark:border-[#4e6656]'
      >
        <div
          aria-hidden='true'
          className='pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_88%_0%,#526b56_0%,transparent_45%),linear-gradient(112deg,#162e26_42%,#234032_100%)]'
        />
        <div
          aria-hidden='true'
          className='pointer-events-none absolute inset-x-7 top-0 h-px bg-linear-to-r from-transparent via-[#e0e9d7]/45 to-transparent'
        />
        <div className='relative z-10 flex w-full min-w-0 items-center gap-4 sm:max-w-[64%] sm:gap-6'>
          <Avatar className='size-14 shrink-0 rounded-2xl border border-white/30 ring-1 ring-black/20 sm:size-20 sm:rounded-[1.2rem]'>
            <AvatarFallback className='rounded-[inherit] bg-linear-to-br from-[#f2f2e3] to-[#c8d8c9] font-serif text-xl font-medium tracking-tight text-[#233e30] sm:text-3xl'>
              {getUserInitials(profile)}
            </AvatarFallback>
          </Avatar>
          <div className='min-w-0'>
            <div className='mb-1.5 text-xs font-medium text-[#d8e4d9]'>
              {getRoleLabel(profile.role)}
            </div>
            <h2 className='font-serif text-2xl leading-[1.12] font-medium tracking-[-0.03em] wrap-anywhere sm:text-[2.625rem]'>
              {displayName}
            </h2>
            <div className='mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-[#d8e4d9]'>
              <span className='min-w-0 wrap-anywhere'>@{profile.username}</span>
              {accountStatus && (
                <StatusBadge
                  label={t(accountStatus.labelKey)}
                  copyable={false}
                  className='h-auto border border-white/20 bg-white/5 px-2 py-0.5 text-xs text-[#eff2e9]'
                />
              )}
            </div>
          </div>
        </div>
        <div className='relative z-10 ml-auto hidden items-center gap-4 border-l border-white/15 pl-5 sm:flex lg:pl-8'>
          <div>
            <p className='text-[10px] font-medium tracking-[0.16em] text-[#cad8cb]/75 uppercase'>
              {t('User ID')}
            </p>
            <p className='mt-1 font-mono text-sm tracking-wide text-[#edf0e8]/90 tabular-nums'>
              {profile.id}
            </p>
          </div>
          <CopyButton
            value={String(profile.id)}
            aria-label={t('Copy User ID')}
            className='size-8 rounded-lg text-[#d4e2d7] hover:bg-white/10 hover:text-white'
          />
        </div>
      </section>

      <div className='mt-8 grid gap-9 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] md:gap-8 lg:mt-10 lg:gap-12'>
        <section aria-labelledby='profile-details-heading' className='min-w-0'>
          <h2
            id='profile-details-heading'
            className='mb-3 text-xl font-semibold tracking-tight'
          >
            {t('Account details')}
          </h2>
          <dl className='divide-y border-y'>
            <div className='grid min-h-13 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-3 py-2.5 sm:hidden'>
              <dt className='text-muted-foreground'>{t('User ID')}</dt>
              <dd className='flex min-w-0 items-center gap-2 font-medium tabular-nums'>
                <span className='min-w-0 wrap-anywhere'>{profile.id}</span>
                <CopyButton
                  value={String(profile.id)}
                  aria-label={t('Copy User ID')}
                  className='size-8'
                />
              </dd>
            </div>
            <div className='grid min-h-13 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-3 py-2.5'>
              <dt className='text-muted-foreground'>{t('Email address')}</dt>
              <dd className='font-medium wrap-anywhere'>
                {profile.email || t('Not provided')}
              </dd>
            </div>
            <div className='grid min-h-13 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-3 py-2.5'>
              <dt className='text-muted-foreground'>{t('User group')}</dt>
              <dd className='font-medium wrap-anywhere'>
                {profile.group || t('Not assigned')}
              </dd>
            </div>
          </dl>
        </section>

        <section aria-labelledby='profile-usage-heading' className='min-w-0'>
          <div className='mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1'>
            <h2
              id='profile-usage-heading'
              className='text-xl font-semibold tracking-tight'
            >
              {t('Usage and balance')}
            </h2>
            <Link
              to='/wallet'
              className='text-muted-foreground hover:text-foreground focus-visible:outline-ring inline-flex items-center gap-1 rounded-sm text-xs font-medium underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-offset-4'
            >
              {t('Wallet')}
              <ArrowUpRight aria-hidden='true' className='size-3.5' />
            </Link>
          </div>
          <dl className='border-y'>
            <div className='py-3.5'>
              <dt className='text-muted-foreground text-xs'>
                {t('Current Balance')}
              </dt>
              <dd className='mt-1 text-3xl font-semibold tracking-[-0.05em] wrap-anywhere text-[#294437] tabular-nums dark:text-[#c0dfcc]'>
                {formatQuota(profile.quota)}
              </dd>
            </div>
            <div className='grid grid-cols-2 divide-x border-t'>
              <div className='min-w-0 py-3.5 pr-3'>
                <dt className='text-muted-foreground text-xs'>
                  {t('Total Usage')}
                </dt>
                <dd className='mt-1 text-base font-medium wrap-anywhere tabular-nums'>
                  {formatQuota(profile.used_quota)}
                </dd>
              </div>
              <div className='min-w-0 py-3.5 pl-3'>
                <dt className='text-muted-foreground text-xs'>
                  {t('API Requests')}
                </dt>
                <dd className='mt-1 text-base font-medium wrap-anywhere tabular-nums'>
                  {formatCompactNumber(profile.request_count, locale)}
                </dd>
              </div>
            </div>
          </dl>
        </section>
      </div>
    </>
  )
}

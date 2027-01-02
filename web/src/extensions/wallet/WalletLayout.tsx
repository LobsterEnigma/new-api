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
import {
  Activity,
  ChartNoAxesColumn,
  Eye,
  EyeOff,
  History,
  Layers,
  Users,
  WalletCards,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LevelCard } from '@/extensions/levels/LevelCard'
import type { UserWalletData } from '@/features/wallet/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota } from '@/lib/format'
import { cn } from '@/lib/utils'

import { Horizon } from './Horizon'
import { walletColors, type WalletLayout } from './layout'

export interface WalletSlots {
  user: Pick<
    UserWalletData,
    'quota' | 'used_quota' | 'request_count' | 'membership'
  > | null
  loading: boolean
  rebates?: ReactNode
  funds: ReactNode
  subscriptions: ReactNode
  available: boolean
  referrals: ReactNode
  openHistory: () => void
}

const accents = {
  jade: '[--primary:#176052] dark:[--primary:#93d9c6]',
  indigo: '[--primary:#444695] dark:[--primary:#bdc6ff]',
  slate: '[--primary:#454549] dark:[--primary:#e0d8c9]',
}

export default function EnhancedWallet(
  props: WalletSlots & { layout: WalletLayout }
) {
  const { t, i18n } = useTranslation()
  const [tab, setTab] = useState<string>(props.layout.first)
  const [hidden, setHidden] = useState(false)
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const metrics = [
    [t('Total Usage'), props.user ? formatQuota(props.user.used_quota) : '—'],
    [
      t('API Requests'),
      props.user ? formatNumber(props.user.request_count, locale) : '—',
    ],
  ]
  const balance = (props.user && formatQuota(props.user.quota)) || '—'
  const mask = (value: string) => (hidden ? '••••' : value)
  return (
    <div
      className={cn(
        'mx-auto flex w-full max-w-5xl flex-col gap-3 [--radius:0.75rem] [--primary-foreground:white] dark:[--primary-foreground:#151515]',
        accents[props.layout.accent]
      )}
    >
      <section
        aria-label={t('Wallet')}
        className={cn(
          'relative isolate overflow-hidden rounded-[22px] bg-linear-to-r shadow-lg shadow-black/10',
          walletColors[props.layout.accent]
        )}
      >
        <div
          className={
            balance.length > 11 ? 'opacity-30 lg:opacity-50' : undefined
          }
        >
          <Horizon />
        </div>
        <div className='relative px-5 py-4 text-[#fff9ee] sm:px-8 sm:py-5'>
          <div className='flex flex-wrap items-center gap-2'>
            <h2 className='text-sm font-medium tracking-wider text-[#f3d7a7]'>
              {t('Current Balance')}
            </h2>
            <Button
              variant='ghost'
              size='icon-sm'
              aria-label={hidden ? t('Show') : t('Hide')}
              aria-pressed={hidden}
              className='text-[#f3d7a7] hover:bg-white/10 hover:text-white'
              onClick={() => setHidden(!hidden)}
            >
              {hidden ? (
                <EyeOff aria-hidden='true' />
              ) : (
                <Eye aria-hidden='true' />
              )}
            </Button>
            <Button
              variant='ghost'
              size='sm'
              className='ml-auto rounded-full border border-[#f2d7a5]/30 bg-black/20 px-3 text-[#ffe7bf] backdrop-blur-sm hover:bg-black/40 hover:text-white'
              onClick={props.openHistory}
            >
              <History aria-hidden='true' />
              {t('Order History')}
            </Button>
          </div>
          <div
            className={cn(
              'mt-2 leading-tight font-medium tracking-[-0.045em] break-all tabular-nums',
              balance.length > 11
                ? 'text-2xl sm:text-4xl lg:text-5xl'
                : 'text-[clamp(1.95rem,9.5vw,2.65rem)] sm:text-5xl'
            )}
          >
            {props.loading ? (
              <Skeleton className='h-14 w-36 bg-white/20' />
            ) : (
              mask(balance)
            )}
          </div>
          <dl className='mt-4 grid max-w-sm grid-cols-2 divide-x divide-white/20 sm:mt-5'>
            {metrics.map(([label, value], index) => (
              <div
                key={label}
                className='min-w-0 first:pr-4 last:pl-5 sm:last:pl-8'
              >
                <dt className='flex items-center gap-2 text-xs text-white/80'>
                  {index === 0 ? (
                    <ChartNoAxesColumn
                      aria-hidden='true'
                      className='size-4 text-[#f3d7a7]'
                    />
                  ) : (
                    <Activity
                      aria-hidden='true'
                      className='size-4 text-[#f3d7a7]'
                    />
                  )}
                  {label}
                </dt>
                <dd className='mt-1 text-lg font-medium break-all tabular-nums sm:text-xl'>
                  {props.loading ? (
                    <Skeleton className='h-6 w-20 bg-white/20' />
                  ) : (
                    mask(value)
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      <LevelCard membership={props.user?.membership} hidden={hidden} />
      {props.rebates}
      <Tabs
        value={tab === 'subscriptions' && !props.available ? 'funds' : tab}
        onValueChange={setTab}
        className='min-w-0 gap-4'
      >
        <TabsList
          variant='line'
          aria-label={t('Wallet')}
          className='h-auto w-full justify-start gap-2 overflow-x-auto border-b group-data-horizontal/tabs:h-11 sm:gap-7'
        >
          <TabsTrigger
            className='data-active:text-primary data-active:after:bg-primary flex-none text-sm data-active:after:bottom-0 sm:text-base'
            value='funds'
          >
            <WalletCards aria-hidden='true' />
            {t('Add Funds')}
          </TabsTrigger>
          {props.available && (
            <TabsTrigger
              className='data-active:text-primary data-active:after:bg-primary flex-none text-sm data-active:after:bottom-0 sm:text-base'
              value='subscriptions'
            >
              <Layers aria-hidden='true' />
              {t('Subscriptions')}
            </TabsTrigger>
          )}
          <TabsTrigger
            className='data-active:text-primary data-active:after:bg-primary flex-none text-sm data-active:after:bottom-0 sm:text-base'
            value='referrals'
          >
            <Users aria-hidden='true' />
            {t('Invites')}
          </TabsTrigger>
        </TabsList>
        <TabsContent keepMounted value='funds'>
          {props.funds}
        </TabsContent>
        <TabsContent keepMounted value='subscriptions'>
          {props.subscriptions}
        </TabsContent>
        <TabsContent keepMounted value='referrals'>
          {props.referrals}
        </TabsContent>
      </Tabs>
    </div>
  )
}

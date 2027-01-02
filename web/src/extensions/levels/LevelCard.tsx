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
import { Crown, Flame } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { toIntlLocale } from '@/i18n/languages'
import { formatUSDPrice } from '@/lib/currency'
import { formatNumber } from '@/lib/format'

export type Membership = {
  rank: number
  name?: string
  recharge: number
  spend: number
  recharge_days: number
  spend_days: number
  discounts?: Record<string, number>
  next?: {
    name: string
    recharge: number
    spend: number
    either: boolean
    discounts?: Record<string, number>
  }
}

export function LevelCard({ membership: m }: { membership?: Membership }) {
  const { t, i18n } = useTranslation()
  if (!m) return null
  const number = (n: number) => formatNumber(n, toIntlLocale(i18n.language))
  const next = m.next
  const nextDiscounts = next?.discounts
  const nextDiscountLabel = nextDiscounts
    ? Object.entries(nextDiscounts)
        .map(([group, off]) => `${group} −${number(off)}%`)
        .join(' · ')
    : ''
  const progressValues = next
    ? [
        next.recharge > 0 ? (m.recharge * 100) / next.recharge : null,
        next.spend > 0 ? (m.spend * 100) / next.spend : null,
      ].filter((value): value is number => value !== null)
    : []
  const nextProgress = next
    ? Math.min(
        100,
        Math.max(
          0,
          next.either
            ? Math.max(...progressValues)
            : Math.min(...progressValues)
        )
      )
    : 100
  return (
    <section className='via-card group via-background/80 relative mb-4 overflow-hidden rounded-2xl border border-amber-500/25 bg-gradient-to-br from-amber-500/10 to-violet-500/10 p-5 shadow-[0_18px_55px_-35px_rgba(245,158,11,0.7)]'>
      <div
        aria-hidden='true'
        className='pointer-events-none absolute -top-16 -right-12 size-40 rounded-full bg-amber-300/10 blur-3xl transition-transform duration-700 group-hover:-translate-x-3 group-hover:translate-y-3'
      />
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h2 className='flex items-center gap-2 text-lg font-semibold break-all'>
          <Crown className='size-5 text-amber-600 dark:text-amber-300' />
          Lv.{m.rank} · {m.name ?? t('Standard rate')}
        </h2>
        {next && (
          <span className='text-muted-foreground text-sm'>
            {t('Next level')} · {next.name}
          </span>
        )}
      </div>
      {next && (
        <div className='relative mt-4 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3'>
          <div className='mb-2 flex items-center justify-between gap-3 text-sm'>
            <span className='flex items-center gap-1.5 font-medium'>
              <Flame className='size-4 animate-pulse text-orange-500' />
              {t('Almost there')}
            </span>
            <span className='text-muted-foreground tabular-nums'>
              {number(nextProgress)}%
            </span>
          </div>
          <div className='h-2 overflow-hidden rounded-full bg-amber-500/15'>
            <div
              className='h-full rounded-full bg-gradient-to-r from-orange-500 via-amber-400 to-yellow-300 shadow-[0_0_16px_rgba(251,146,60,0.75)] transition-[width] duration-700'
              style={{ width: `${nextProgress}%` }}
            />
          </div>
          <p className='text-muted-foreground mt-2 text-xs leading-relaxed'>
            {t('Reach {{name}} to unlock {{discount}}.', {
              name: next.name,
              discount: nextDiscountLabel || t('new benefits'),
            })}
          </p>
        </div>
      )}
      {m.discounts && (
        <div className='mt-3 flex flex-wrap gap-2'>
          {Object.entries(m.discounts).map(([group, off]) => (
            <Badge variant='secondary' key={group}>
              {group} · −{number(off)}%
            </Badge>
          ))}
        </div>
      )}
      <div className='mt-4 grid gap-4 sm:grid-cols-2'>
        {(['recharge', 'spend'] as const).map((key) => {
          const days = key === 'recharge' ? m.recharge_days : m.spend_days
          const label =
            key === 'recharge' ? t('Credited top-ups') : t('Net spend')
          const goal = next?.[key] ?? 0
          if (!goal && !m[key]) return null
          return (
            <div key={key} className='space-y-2 text-sm'>
              <div className='flex flex-wrap justify-between gap-2'>
                <span>
                  {label} · {days ? `${days} ${t('days')}` : t('All history')}
                </span>
                <strong className='tabular-nums'>
                  {formatUSDPrice(m[key])}
                  {goal > 0 && ` / ${formatUSDPrice(goal)}`}
                </strong>
              </div>
              {goal > 0 && (
                <Progress
                  aria-label={label}
                  value={Math.min(100, (m[key] * 100) / goal)}
                />
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

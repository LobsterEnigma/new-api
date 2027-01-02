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
import { cn } from '@/lib/utils'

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

export function LevelCard({
  membership: m,
  hidden = false,
}: {
  membership?: Membership
  hidden?: boolean
}) {
  const { t, i18n } = useTranslation()
  if (!m) return null
  const next = m.next
  const number = (value: number) =>
    formatNumber(value, toIntlLocale(i18n.language))
  const goals = (['recharge', 'spend'] as const).filter(
    (key) => (next?.[key] ?? 0) > 0
  )
  const nextRates = Object.entries(next?.discounts ?? {})
  return (
    <section
      aria-label={t('User levels')}
      className='bg-card text-card-foreground @container min-w-0 overflow-hidden rounded-2xl border shadow-sm'
    >
      <div className='flex flex-col gap-4 bg-linear-to-r from-amber-500/[0.075] via-transparent to-transparent px-4 py-4 @3xl:flex-row @3xl:items-center @3xl:gap-6 @3xl:px-6'>
        <div className='flex min-w-0 items-center gap-3 @3xl:flex-1'>
          <div className='flex size-11 shrink-0 items-center justify-center rounded-2xl border border-amber-500/30 bg-linear-to-br from-amber-50 to-amber-200/70 text-amber-900 shadow-xs dark:from-amber-300/15 dark:to-amber-500/5 dark:text-amber-300'>
            <Crown className='size-5' aria-hidden />
          </div>
          <div className='min-w-0 space-y-1.5 [overflow-wrap:anywhere]'>
            <h2 className='text-base font-semibold tracking-tight'>
              Lv.{m.rank} · {m.name || t('Standard rate')}
            </h2>
            {m.discounts && Object.keys(m.discounts).length > 0 && (
              <div className='flex flex-wrap gap-1'>
                {Object.entries(m.discounts).map(([group, off]) => (
                  <Badge
                    key={group}
                    variant='secondary'
                    className='max-w-full whitespace-normal'
                  >
                    {group} · −{number(off)}%
                  </Badge>
                ))}
              </div>
            )}
            {next && (
              <div className='text-muted-foreground flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs'>
                <span>
                  {t('Next level')} · {next.name}
                </span>
                {nextRates.map(([group, off]) => (
                  <span
                    key={group}
                    className='font-medium text-amber-800 dark:text-amber-300'
                  >
                    {group} −{number(off)}%
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        {next && goals.length > 0 && !hidden && (
          <div className='grid min-w-0 gap-4 @md:auto-cols-fr @md:grid-flow-col @3xl:flex-[2] @3xl:border-s @3xl:ps-6'>
            {goals.map((key) => {
              const goal = next[key]
              const value = m[key]
              const days = key === 'recharge' ? m.recharge_days : m.spend_days
              const label =
                key === 'recharge' ? t('Credited top-ups') : t('Net spend')
              const met = value >= goal
              const percent = Math.min(100, Math.max(0, (value * 100) / goal))
              const gap = Math.ceil((goal - value) * 100 - 1e-8) / 100
              return (
                <div key={key} className='min-w-0 space-y-2 text-xs'>
                  <div className='flex flex-wrap items-center justify-between gap-1'>
                    <span className='font-medium'>
                      {label}{' '}
                      <span className='text-muted-foreground font-normal'>
                        · {days ? `${days} ${t('days')}` : t('All history')}
                      </span>
                    </span>
                    <span
                      className={
                        met
                          ? 'font-medium text-emerald-700 dark:text-emerald-300'
                          : 'font-medium text-amber-800 dark:text-amber-300'
                      }
                    >
                      {met
                        ? t('Met')
                        : t('{{amount}} more to qualify', {
                            amount: formatUSDPrice(gap),
                          })}
                    </span>
                  </div>
                  <div className='relative'>
                    <Progress
                      aria-label={label}
                      value={percent}
                      className={cn(
                        '[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-track]]:rounded-full [&_[data-slot=progress-indicator]]:rounded-full motion-safe:[&_[data-slot=progress-indicator]]:duration-700 motion-reduce:[&_[data-slot=progress-indicator]]:transition-none',
                        met
                          ? '[&_[data-slot=progress-indicator]]:bg-emerald-500'
                          : '[&_[data-slot=progress-indicator]]:bg-linear-to-r [&_[data-slot=progress-indicator]]:from-amber-400 [&_[data-slot=progress-indicator]]:to-orange-500'
                      )}
                    />
                    {!met && percent > 0 && (
                      <span
                        aria-hidden
                        className='absolute top-1/2 -translate-x-1/2 -translate-y-1/2 motion-safe:transition-[left] motion-safe:duration-700'
                        style={{ left: `clamp(6px, ${percent}%, 100% - 6px)` }}
                      >
                        <Flame className='size-4 fill-amber-300 text-orange-600 drop-shadow-sm motion-safe:animate-pulse' />
                      </span>
                    )}
                  </div>
                  <div className='text-muted-foreground flex flex-wrap justify-between gap-1 tabular-nums'>
                    <span>
                      {formatUSDPrice(value)} / {formatUSDPrice(goal)}
                    </span>
                    {goals.length > 1 && key === goals[0] && (
                      <span>
                        {next.either
                          ? t('Meet either target')
                          : t('Both targets required')}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}

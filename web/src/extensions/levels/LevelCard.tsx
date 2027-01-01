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
import { Crown } from 'lucide-react'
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
  next?: { name: string; recharge: number; spend: number; either: boolean }
}

export function LevelCard({ membership: m }: { membership?: Membership }) {
  const { t, i18n } = useTranslation()
  if (!m) return null
  const number = (n: number) => formatNumber(n, toIntlLocale(i18n.language))
  const next = m.next
  return (
    <section className='via-card mb-4 rounded-2xl border border-amber-500/20 bg-gradient-to-br from-amber-500/10 to-violet-500/5 p-5'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h2 className='flex items-center gap-2 text-lg font-semibold break-all'>
          <Crown className='size-5 text-amber-600 dark:text-amber-300' />
          Lv.{m.rank} · {m.name ?? t('Standard rate')}
        </h2>
        {next && (
          <span className='text-muted-foreground text-sm'>
            {t('Next level')} · {next.name} ·{' '}
            {next.either
              ? t('Meet either threshold')
              : t('Meet all thresholds')}
          </span>
        )}
      </div>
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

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
import { Timer } from 'lucide-react'
import { useState, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupMultiplierBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import type { PlanRecord } from '@/features/subscriptions/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatUSDPrice } from '@/lib/currency'
import { formatTimestamp } from '@/lib/format'

import { activeSale, type GroupSale } from './sales'
import { formatSubscriptionPrice } from './subscription-price'

// The wallet and any later-opened dialog must share the same absolute
// deadline. A decrementing resend timer would drift when the tab sleeps.
function OfferTimer({ deadline }: { deadline: number }) {
  const { t, i18n } = useTranslation()
  const dayFormat = useMemo(
    () =>
      new Intl.NumberFormat(toIntlLocale(i18n.language), {
        style: 'unit',
        unit: 'day',
        unitDisplay: 'long',
      }),
    [i18n.language]
  )
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const update = () => setNow(Date.now())
    const id = window.setInterval(update, 1000)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  const left = Math.max(0, Math.ceil((deadline - now) / 1000))
  const days = Math.floor(left / 86400)
  const clock = [
    Math.floor(left / 3600) % 24,
    Math.floor(left / 60) % 60,
    left % 60,
  ]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
  return (
    <span
      role='timer'
      className='inline-flex w-fit flex-wrap items-center gap-1.5 rounded-lg bg-rose-500/10 px-2 py-1 text-xs font-medium tracking-normal text-rose-700 dark:text-rose-300'
    >
      <Timer className='size-3.5' aria-hidden />
      {left === 0 ? (
        t('Expired')
      ) : (
        <>
          {t('Offer ends in')}
          <strong className='font-mono text-sm tabular-nums'>
            {days > 0 && `${dayFormat.format(days)} `}
            {clock}
          </strong>
        </>
      )}
    </span>
  )
}

export function SalePrice(props: {
  record: PlanRecord
  epay: boolean
  eligible: boolean
}) {
  const { t } = useTranslation()
  const original = formatSubscriptionPrice(props.record, props.epay)
  const sale = activeSale(props.record, props.eligible)
  if (!sale) return original
  const current =
    props.epay && props.record.epay_cny
      ? `¥${sale.price.toFixed(2)}`
      : formatUSDPrice(sale.price)
  return (
    <span className='inline-flex flex-col gap-1.5'>
      <span className='flex flex-wrap items-baseline gap-x-2 tabular-nums'>
        <strong className='text-rose-600 dark:text-rose-400'>{current}</strong>
        <del className='text-muted-foreground text-sm font-normal'>
          {original}
        </del>
      </span>
      {props.record.saleDeadlineMs && (
        <OfferTimer
          key={props.record.saleDeadlineMs}
          deadline={props.record.saleDeadlineMs}
        />
      )}
      <span className='flex flex-wrap items-center gap-1.5 text-xs font-medium tracking-normal'>
        <Badge className='bg-rose-500/10 text-rose-700 dark:text-rose-300'>
          {t('Limited offer')}
        </Badge>
        <span className='text-muted-foreground'>
          {t('Ends at')} {formatTimestamp(sale.ends)}
        </span>
      </span>
    </span>
  )
}

export function GroupSaleLabel({ sale }: { sale?: GroupSale }) {
  const { t } = useTranslation()
  if (
    !sale ||
    sale.server_time < sale.starts ||
    sale.server_time >= sale.ends
  ) {
    return null
  }
  return (
    <span className='flex flex-wrap items-center gap-1.5 text-xs font-medium'>
      <span className='text-rose-700 dark:text-rose-300'>
        {t('Limited offer')}
      </span>
      <del className='text-muted-foreground tabular-nums'>{sale.regular}×</del>
      <GroupMultiplierBadge
        ratio={sale.price}
        className='border-rose-500/20 bg-rose-500/10 text-rose-700 dark:text-rose-300'
      />
      <span className='text-muted-foreground'>
        {t('Ends at')} {formatTimestamp(sale.ends)}
      </span>
    </span>
  )
}

export function GroupSaleBanner({
  sales,
}: {
  sales?: Record<string, GroupSale>
}) {
  const active = Object.entries(sales ?? {}).filter(
    ([, sale]) =>
      sale.starts <= sale.server_time && sale.server_time < sale.ends
  )
  if (!active.length) return null
  return (
    <div className='mx-auto mt-4 flex flex-wrap justify-center gap-2'>
      {active.map(([name, sale]) => (
        <div
          key={name}
          className='flex flex-wrap items-center gap-2 rounded-xl border border-rose-500/20 bg-rose-500/5 px-3 py-2 text-sm'
        >
          <strong className='break-all'>{name}</strong>
          <GroupSaleLabel sale={sale} />
        </div>
      ))}
    </div>
  )
}

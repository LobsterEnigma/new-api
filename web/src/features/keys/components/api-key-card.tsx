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
import { flexRender, type Row } from '@tanstack/react-table'
import { ChevronDown, KeyRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'

import { API_KEY_STATUS, API_KEY_STATUSES } from '../constants'
import type { ApiKey } from '../types'
import { ApiKeyQuotaCell } from './api-key-quota-cell'
import { ApiKeyActivityCell } from './api-key-timestamp-cell'
import {
  ApiKeyCell,
  IpRestrictionsCell,
  ModelLimitsCell,
} from './api-keys-cells'
import { DataTableRowActions } from './data-table-row-actions'

// Artwork uses only the public numeric ID. Never derive it from key material.
const finishes = [
  '[--ink:#3158bc] [--glint:#6eb9fa]',
  '[--ink:#05685e] [--glint:#5cdbbd]',
  '[--ink:#84439c] [--glint:#e8a3c1]',
  '[--ink:#a54a1d] [--glint:#f7bc56]',
  '[--ink:#4d459c] [--glint:#9b96ff]',
]
const engravings = finishes.map((_, index) =>
  Array.from({ length: 36 }, (_, i) => {
    const bend = [0, 42, -26, 18, -12][index]
    return `M0 ${66 + i * 1.7} C${94 + bend} ${130 - i * 2} ${122 + bend} ${-70 + i * 5} ${248 + bend} ${32 + bend * 0.6 + i * 1.7} S344 ${136 - i * 4} 430 ${20 + bend - i * 2}`
  }).join(' ')
)

export function ApiKeyCard({ row, now }: { row: Row<ApiKey>; now: number }) {
  const { t } = useTranslation()
  const item = row.original
  const status = API_KEY_STATUSES[item.status]
  const enabled = item.status === API_KEY_STATUS.ENABLED
  const index = Math.abs(item.id - 1) % finishes.length
  const cell = (id: string) => {
    const field = row.getAllCells().find((c) => c.column.id === id)
    return field && flexRender(field.column.columnDef.cell, field.getContext())
  }
  return (
    <article
      aria-label={item.name}
      className={cn(
        'group/key relative flex h-full min-w-0 flex-col',
        enabled ? finishes[index] : '[--ink:#586679] [--glint:#aabbcc]'
      )}
    >
      <div
        aria-hidden
        className='pointer-events-none absolute inset-x-0 top-0 h-32 overflow-hidden rounded-t-[inherit] [mask-image:linear-gradient(black_10%,transparent)]'
      >
        <div
          className='absolute inset-0 opacity-25 dark:opacity-35'
          style={{
            background:
              'radial-gradient(ellipse at 90% 5%,var(--glint),transparent 60%),linear-gradient(110deg,var(--glint),transparent 75%)',
          }}
        />
        <svg
          viewBox='0 0 420 120'
          preserveAspectRatio='none'
          fill='none'
          className='absolute inset-0 size-full [mask-image:linear-gradient(105deg,transparent_28%,black_88%)] opacity-45 motion-safe:transition-transform motion-safe:duration-700 motion-safe:group-hover/key:scale-110 dark:opacity-65'
        >
          <path d={engravings[index]} stroke='var(--ink)' strokeWidth='.7' />
          <path
            d={engravings[index]}
            transform='translate(30 -16) rotate(6 220 60)'
            stroke='var(--glint)'
            strokeWidth='1'
          />
        </svg>
      </div>
      <div className='relative flex flex-1 flex-col gap-4 px-5 pt-5 pb-4'>
        <div className='flex items-center gap-3'>
          <div
            aria-hidden
            className='relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-[13px] bg-linear-to-br from-(--glint) via-(--ink) to-(--ink) text-white shadow-[inset_0_1px_1px_#fffc,inset_0_-2px_4px_#0002,0_4px_9px_-4px_var(--ink)]'
          >
            <div className='absolute -top-5 -left-2 h-10 w-16 -rotate-30 bg-white/20' />
            <KeyRound className='size-5 drop-shadow-sm' strokeWidth={1.7} />
          </div>
          <div className='min-w-0 flex-1'>
            <h2
              className='truncate text-base leading-6 font-semibold tracking-tight group-has-[[data-panel-open]]/key:wrap-anywhere group-has-[[data-panel-open]]/key:whitespace-normal'
              title={item.name}
            >
              {item.name}
            </h2>
            {status && (
              <div className='flex items-center gap-1.5 text-xs'>
                <span
                  className={cn(
                    'size-1.5 rounded-full',
                    enabled ? 'bg-emerald-500' : 'bg-muted-foreground'
                  )}
                />
                <StatusBadge
                  className='px-0 text-xs'
                  label={t(status.label)}
                  variant={status.variant}
                  copyable={false}
                />
              </div>
            )}
          </div>
          <div className='bg-card/80 self-start rounded-md p-1 backdrop-blur-sm'>
            {cell('select')}
          </div>
        </div>
        <div className='border-foreground/[0.06] bg-background/70 rounded-xl border px-2.5 py-1 shadow-[inset_0_1px_3px_#00000006] backdrop-blur-md [&_button:first-child]:min-w-0 [&_button:first-child]:px-0 [&_button:first-child]:font-mono [&_button:first-child]:text-[13px] [&>div]:justify-between'>
          <ApiKeyCell apiKey={item} />
        </div>
        <div className='flex min-w-0 items-center justify-between gap-3 text-sm'>
          <span className='text-muted-foreground shrink-0'>{t('Group')}</span>
          <div className='min-w-0'>{cell('group')}</div>
        </div>
        <div className='min-h-[3.625rem] min-w-0 [&_[data-slot=api-key-quota-values]>span:nth-child(2)]:font-semibold [&_[data-slot=progress-indicator]]:rounded-full [&_[data-slot=progress-track]]:rounded-full'>
          <ApiKeyQuotaCell apiKey={item} now={now} variant='card' />
        </div>
      </div>
      <Collapsible className='border-border/60 bg-muted/20 relative border-t px-4'>
        <div className='flex min-h-12 items-center justify-between gap-1'>
          <CollapsibleTrigger
            render={
              <Button
                variant='ghost'
                size='sm'
                className='text-muted-foreground gap-1 text-xs data-panel-open:[&_svg]:rotate-180'
              />
            }
          >
            {t('Details')}
            <ChevronDown
              aria-hidden
              className='size-3.5 motion-safe:transition-transform'
            />
          </CollapsibleTrigger>
          <DataTableRowActions row={row} />
        </div>
        <CollapsibleContent className='space-y-4 px-1 pt-1 pb-4 text-xs'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <ModelLimitsCell apiKey={item} detailsTrigger='click' />
            <IpRestrictionsCell apiKey={item} detailsTrigger='click' />
          </div>
          <ApiKeyActivityCell apiKey={item} now={now} layout='columns' />
          <div className='flex items-center justify-between gap-1'>
            <span className='text-muted-foreground'>{t('Expires')}</span>
            {cell('expired_time')}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </article>
  )
}

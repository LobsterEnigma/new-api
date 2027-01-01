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
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from '@/components/ui/tooltip'
import { SalePrice } from '@/extensions/business/SalePrice'
import { formatDuration, formatResetPeriod } from '@/features/subscriptions/lib'
import type {
  PlanRecord,
  UserSubscriptionRecord,
} from '@/features/subscriptions/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatQuota, formatTimestamp } from '@/lib/format'

type Props = {
  epayAvailable?: boolean
  pancakeAvailable?: boolean
  records: UserSubscriptionRecord[]
  plans: PlanRecord[]
  titles: Map<number, string>
  counts: Map<number, number>
  controls: ReactNode
  warning: ReactNode
  summary: ReactNode
  isCurrent: (record: UserSubscriptionRecord) => boolean
  remainingDays: (record: UserSubscriptionRecord) => number
  onBuy: (plan: PlanRecord) => void
  renderPlanBenefits?: (plan: PlanRecord) => ReactNode
}

export function Subscriptions(props: Props) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [expanded, setExpanded] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const groups = [
    ...new Set(props.plans.flatMap(({ plan }) => plan.allowed_groups ?? [])),
  ]
  const group = selected && groups.includes(selected) ? selected : null
  const plans = props.plans.filter(
    ({ plan }) =>
      !group ||
      !plan.allowed_groups?.length ||
      plan.allowed_groups.includes(group)
  )
  const sorted = [...props.records].sort(
    (a, b) => Number(props.isCurrent(b)) - Number(props.isCurrent(a))
  )
  const currentCount = sorted.filter(props.isCurrent).length
  const previewSize = Math.min(2, currentCount || 1)
  const visible = expanded ? sorted : sorted.slice(0, previewSize)

  return (
    <div className='space-y-6'>
      <section aria-label={t('My Subscriptions')} className='space-y-2'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex flex-wrap items-center gap-3'>
            <h3 className='text-base font-semibold'>{t('My Subscriptions')}</h3>
            <span className='flex items-center gap-2 text-xs'>
              {props.summary}
            </span>
          </div>
          {props.controls}
        </div>
        {props.warning}
        {visible.length > 0 && (
          <div className='bg-card divide-y rounded-2xl border px-4 sm:px-5'>
            {visible.map((record) => {
              const s = record.subscription
              const current = props.isCurrent(record)
              const cancelled = s.status === 'cancelled'
              const limited = s.amount_total > 0
              const exhausted = limited && s.amount_used >= s.amount_total
              const remaining = Math.max(0, s.amount_total - s.amount_used)
              const used = limited
                ? Math.round((100 * s.amount_used) / s.amount_total)
                : 0
              const inactiveLabel = cancelled ? t('Cancelled') : t('Expired')
              const activeLabel = exhausted ? t('Used up') : t('Active')
              const activeVariant = exhausted ? 'warning' : 'success'
              const inactiveExpiry = cancelled
                ? t('Cancelled at')
                : t('Expired at')
              const expiry = current ? t('Until') : inactiveExpiry
              const title = props.titles.get(s.plan_id)
              return (
                <article
                  key={s.id}
                  className='grid min-w-0 gap-2 py-3 text-xs wrap-anywhere md:grid-cols-[1fr_1.05fr_1fr] md:items-center md:gap-6 md:py-4'
                >
                  <div className='space-y-2'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <h4 className='text-sm font-semibold'>
                        {title || t('Subscription')}{' '}
                        <span className='text-muted-foreground text-xs font-normal'>
                          #{s.id}
                        </span>
                      </h4>
                      <StatusBadge
                        copyable={false}
                        label={current ? activeLabel : inactiveLabel}
                        variant={current ? activeVariant : 'neutral'}
                        type='badge'
                      />
                    </div>
                    <div className='text-muted-foreground flex flex-wrap items-center gap-1.5'>
                      {s.allowed_groups?.length
                        ? s.allowed_groups.map((name) => (
                            <GroupBadge
                              className='bg-muted px-2 py-0.5'
                              type='badge'
                              key={name}
                              group={name}
                            />
                          ))
                        : t('All Groups')}
                      {current && (
                        <span>
                          {t('{{count}} days remaining', {
                            count: props.remainingDays(record),
                          })}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className='space-y-2 tabular-nums'>
                    {limited ? (
                      <>
                        <div className='flex flex-wrap items-baseline justify-between gap-1'>
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <button
                                  type='button'
                                  className='cursor-help text-left'
                                />
                              }
                            >
                              <span className='text-muted-foreground'>
                                {t('Remaining')}{' '}
                              </span>
                              <strong className='text-base font-semibold'>
                                {formatQuota(remaining)}
                              </strong>
                              <span className='text-muted-foreground'>
                                {' '}
                                / {formatQuota(s.amount_total)}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>
                              {t('Raw Quota')} · {t('Used')}{' '}
                              {formatNumber(s.amount_used, locale)} /{' '}
                              {formatNumber(s.amount_total, locale)} ·{' '}
                              {t('Remaining')} {formatNumber(remaining, locale)}
                            </TooltipContent>
                          </Tooltip>
                          <span className='text-muted-foreground'>
                            {t('Used')} {formatNumber(used, locale)}%
                          </span>
                        </div>
                        {current && !exhausted && (
                          <Progress
                            aria-label={t('Used')}
                            value={Math.min(100, Math.max(0, used))}
                          />
                        )}
                      </>
                    ) : (
                      <strong>{t('Unlimited')}</strong>
                    )}
                  </div>
                  <div className='text-muted-foreground space-y-1 tabular-nums md:text-right'>
                    {!!(current && s.next_reset_time) && (
                      <p>
                        {t('Next reset')} {formatTimestamp(s.next_reset_time)}
                      </p>
                    )}
                    <p>
                      {expiry} {formatTimestamp(s.end_time)}
                    </p>
                  </div>
                </article>
              )
            })}
            {sorted.length > previewSize && (
              <div className='py-1 text-center'>
                <Button
                  size='sm'
                  variant='ghost'
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded
                    ? t('Collapse')
                    : `${t('Show All')} (${formatNumber(
                        sorted.length,
                        locale
                      )})`}
                </Button>
              </div>
            )}
          </div>
        )}
      </section>
      <section aria-label={t('Subscription Plans')} className='space-y-3'>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <h3 className='text-base font-semibold'>{t('Subscription Plans')}</h3>
          {groups.length > 0 && (
            <div
              role='group'
              aria-label={t('Usable Groups')}
              className='bg-muted/70 flex max-w-full gap-1 overflow-x-auto rounded-2xl p-1'
            >
              {[null, ...groups].map((name) => (
                <Button
                  type='button'
                  key={name === null ? 'all' : `group-${name}`}
                  size='sm'
                  variant={group === name ? 'default' : 'ghost'}
                  className='h-auto max-w-full shrink-0 rounded-full px-3 py-1.5 text-xs wrap-anywhere whitespace-normal'
                  aria-pressed={name === group}
                  onClick={() => setSelected(name)}
                >
                  {name ?? t('All')}
                </Button>
              ))}
            </div>
          )}
        </div>
        <div className='grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-3'>
          {plans.map((p) => {
            const plan = p.plan
            const limit = plan.max_purchase_per_user
            const count = props.counts.get(plan.id) ?? 0
            const reached = limit > 0 && count >= limit
            return (
              <article
                key={plan.id}
                className='bg-card from-primary/[0.035] hover:border-primary/50 flex min-w-0 flex-col gap-3 rounded-2xl border bg-linear-to-b to-transparent to-55% p-5 wrap-anywhere transition-colors hover:shadow-sm'
              >
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <h4 className='text-base font-semibold'>
                    {plan.title || t('Subscription Plans')}
                  </h4>
                  <div className='text-muted-foreground flex max-w-full flex-wrap gap-1 text-xs'>
                    {plan.allowed_groups?.length
                      ? plan.allowed_groups.map((name) => (
                          <GroupBadge
                            className='bg-muted px-2 py-0.5'
                            type='badge'
                            key={name}
                            group={name}
                          />
                        ))
                      : t('All Groups')}
                  </div>
                </div>
                {plan.subtitle && (
                  <p className='text-muted-foreground text-xs'>
                    {plan.subtitle}
                  </p>
                )}
                <div className='flex flex-wrap items-baseline gap-2'>
                  <span className='text-3xl font-semibold tracking-tight tabular-nums'>
                    <SalePrice
                      record={p}
                      epay={!!props.epayAvailable}
                      eligible={
                        !!props.epayAvailable ||
                        plan.allow_balance_pay !== false ||
                        !!(
                          props.pancakeAvailable &&
                          plan.waffo_pancake_product_id
                        )
                      }
                    />
                  </span>
                  <span className='text-muted-foreground text-sm'>
                    / {formatDuration(plan, t)}
                  </span>
                </div>
                <dl className='text-muted-foreground flex-1 space-y-2 border-t pt-3 text-sm'>
                  <div className='flex justify-between gap-2'>
                    <dt>{t('Total Quota')}</dt>
                    <dd className='text-foreground font-medium'>
                      {plan.total_amount > 0
                        ? formatQuota(plan.total_amount)
                        : t('Unlimited')}
                    </dd>
                  </div>
                  <div className='flex justify-between gap-2'>
                    <dt>{t('Quota Reset')}</dt>
                    <dd className='text-foreground'>
                      {formatResetPeriod(plan, t)}
                    </dd>
                  </div>
                  {plan.upgrade_group && (
                    <div className='flex justify-between gap-2'>
                      <dt>{t('Upgrade Group')}</dt>
                      <dd>{plan.upgrade_group}</dd>
                    </div>
                  )}
                  {limit > 0 && (
                    <div className='flex justify-between gap-2'>
                      <dt>{t('Purchase Limit')}</dt>
                      <dd>
                        {formatNumber(count, locale)} /{' '}
                        {formatNumber(limit, locale)}
                      </dd>
                    </div>
                  )}
                </dl>
                {props.renderPlanBenefits?.(p)}
                <Button
                  className='mt-1 h-9 w-full rounded-lg'
                  disabled={reached}
                  onClick={() => props.onBuy(p)}
                >
                  {reached ? t('Limit Reached') : t('Subscribe Now')}
                </Button>
              </article>
            )
          })}
        </div>
        {!plans.length && (
          <p className='text-muted-foreground text-sm'>
            {t('No plans available')}
          </p>
        )}
      </section>
    </div>
  )
}

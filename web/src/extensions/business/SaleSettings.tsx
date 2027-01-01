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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { DateTimePicker } from '@/components/datetime-picker'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { getAdminPlans } from '@/features/subscriptions/api'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import { formatTimestamp } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'

import { formatSubscriptionPrice } from './subscription-price'

const records = z.record(
  z.string(),
  z.object({
    price: z.number().positive(),
    starts: z.number().int(),
    ends: z.number().int(),
  })
)
type Sales = z.infer<typeof records>
type Target = { value: string; label: string; regular: number; unit: string }

export function SaleSettings(props: {
  plans: boolean
  options?: { key: string; value: string }[]
  disabled: boolean
}) {
  const key = props.plans ? 'SubscriptionSaleOffers' : 'GroupSaleOffers'
  const plans = useQuery({
    queryKey: ['sale-admin-plans'],
    enabled: props.plans,
    queryFn: async () => requireServerSuccess(await getAdminPlans()).data ?? [],
  })
  if (props.plans && plans.isPending) return <LoadingState inline size='sm' />
  if (props.plans && plans.isError) {
    return <ErrorState onRetry={() => void plans.refetch()} />
  }
  const option = (name: string) =>
    props.options?.find((item) => item.key === name)?.value || '{}'
  let sales: Sales
  let targets: Target[]
  try {
    sales = records.parse(JSON.parse(option(key)))
    if (props.plans) {
      targets = (plans.data ?? [])
        .filter((p) => p.plan.price_amount > 0)
        .map((p) => ({
          value: String(p.plan.id),
          label: `${p.plan.title} #${p.plan.id} · ${formatSubscriptionPrice(p)}`,
          regular: p.plan.price_amount,
          unit: p.epay_cny ? '¥' : '$',
        }))
    } else {
      const groups = z
        .record(z.string(), z.number())
        .parse(JSON.parse(option('GroupRatio')))
      targets = Object.entries(groups)
        .filter(([name, ratio]) => name !== 'auto' && ratio > 0)
        .map(([name, ratio]) => ({
          value: name,
          label: `${name} · ${ratio}×`,
          regular: ratio,
          unit: '×',
        }))
    }
  } catch {
    return <ErrorState />
  }
  return (
    <SaleEditor
      key={option(key)}
      optionKey={key}
      plans={props.plans}
      sales={sales}
      targets={targets}
      disabled={props.disabled}
    />
  )
}

function SaleEditor(props: {
  optionKey: string
  plans: boolean
  sales: Sales
  targets: Target[]
  disabled: boolean
}) {
  const { t } = useTranslation()
  const update = useUpdateOption()
  const client = useQueryClient()
  const [now, setNow] = useState(() => Date.now())
  const [target, setTarget] = useState('')
  const [price, setPrice] = useState('')
  const [start, setStart] = useState<Date>()
  const [end, setEnd] = useState<Date>()
  const [remove, setRemove] = useState('')
  const selected = props.targets.find((item) => item.value === target)
  const busy = props.disabled || update.isPending
  const validPrice =
    !!selected &&
    /^\d+(\.\d+)?$/.test(price) &&
    (!props.plans || /^\d+(\.\d{1,2})?$/.test(price)) &&
    Number(price) > 0 &&
    Number(price) < selected.regular
  const save = (sales: Sales) =>
    update.mutate(
      { key: props.optionKey, value: JSON.stringify(sales) },
      {
        onSuccess: () => {
          setRemove('')
          void client.invalidateQueries({ queryKey: ['pricing'] })
          void client.invalidateQueries({ queryKey: ['user-groups'] })
        },
      }
    )
  const select = (value: string) => {
    const sale = props.sales[value]
    setTarget(value)
    setStart(sale ? new Date(sale.starts * 1000) : undefined)
    setEnd(sale ? new Date(sale.ends * 1000) : undefined)
    setPrice(sale ? String(sale.price) : '')
  }
  return (
    <div className='space-y-3 pt-1'>
      <p className='text-muted-foreground text-xs leading-relaxed'>
        {props.plans
          ? t(
              'Discounts apply to balance, Epay and Waffo Pancake. Stripe and Creem use their own prices.'
            )
          : t(
              'Lower personal rates are preserved. The regular rate resumes automatically.'
            )}
      </p>
      {Object.entries(props.sales).map(([id, sale]) => {
        const item = props.targets.find((x) => x.value === id)
        return (
          <div
            key={id}
            className='flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm'
          >
            <div className='min-w-0'>
              <p className='font-medium break-all'>
                {item?.label ?? id} → {props.plans ? item?.unit : ''}
                {sale.price}
                {!props.plans && '×'}
              </p>
              <p className='text-muted-foreground text-xs tabular-nums'>
                {formatTimestamp(sale.starts)} – {formatTimestamp(sale.ends)}
              </p>
            </div>
            <div className='flex gap-1'>
              {item && (
                <Button
                  size='sm'
                  variant='outline'
                  disabled={busy}
                  onClick={() => select(id)}
                >
                  {t('Edit')}
                </Button>
              )}
              <Button
                size='sm'
                variant='ghost'
                disabled={busy}
                onClick={() => setRemove(id)}
              >
                {t('Remove')}
              </Button>
            </div>
          </div>
        )
      })}
      <div className='bg-muted/30 space-y-3 rounded-xl border p-3'>
        <div className='grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]'>
          <Field className='min-w-0'>
            <FieldLabel>{props.plans ? t('Plan') : t('Group')}</FieldLabel>
            <Combobox
              aria-label={props.plans ? t('Plan') : t('Group')}
              options={props.targets}
              value={target}
              onValueChange={(v) => select(v ?? '')}
              disabled={busy}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={props.optionKey}>
              {props.plans ? t('Sale price') : t('Sale multiplier')}{' '}
              {selected?.unit}
            </FieldLabel>
            <Input
              id={props.optionKey}
              inputMode='decimal'
              value={price}
              disabled={busy}
              onChange={(e) => setPrice(e.target.value)}
              aria-invalid={!!price && !validPrice}
            />
          </Field>
        </div>
        {price && !validPrice && (
          <p role='alert' className='text-destructive text-xs'>
            {t('Sale price must be positive and below the regular price.')}
          </p>
        )}
        <Field>
          <FieldLabel>{t('Starts at')}</FieldLabel>
          <DateTimePicker
            value={start}
            onChange={setStart}
            placeholder={t('Start now')}
          />
        </Field>
        <Field>
          <FieldLabel>{t('Ends at')}</FieldLabel>
          <DateTimePicker
            value={end}
            onChange={setEnd}
            placeholder={t('Ends at')}
          />
        </Field>
        <p className='text-muted-foreground text-xs'>
          {t('Local time. Leave the start empty to begin immediately.')}
        </p>
        {end && end.getTime() <= Math.max(start?.getTime() ?? 0, now) && (
          <p role='alert' className='text-destructive text-xs'>
            {t('Choose a future end time after the start.')}
          </p>
        )}
        <Button
          disabled={
            busy ||
            !validPrice ||
            !end ||
            end.getTime() <= Math.max(start?.getTime() ?? 0, now)
          }
          onClick={() => {
            if (!end || end.getTime() <= Date.now()) {
              setNow(Date.now())
              return
            }
            const next = props.sales
            save({
              ...next,
              [target]: {
                price: Number(price),
                starts: Math.floor((start?.getTime() ?? Date.now()) / 1000),
                ends: Math.floor(end.getTime() / 1000),
              },
            })
          }}
        >
          {t('Save changes')}
        </Button>
      </div>
      <ConfirmDialog
        open={!!remove}
        onOpenChange={(open) => {
          if (!open) setRemove('')
        }}
        title={t('Remove promotion?')}
        desc={
          props.targets.find((item) => item.value === remove)?.label ?? remove
        }
        isLoading={busy}
        handleConfirm={() => {
          const next = { ...props.sales }
          delete next[remove]
          save(next)
        }}
      />
    </div>
  )
}

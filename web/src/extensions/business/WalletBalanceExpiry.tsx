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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency, getCurrencyLabel } from '@/lib/currency'
import dayjs from '@/lib/dayjs'
import { formatTimestamp, parseQuotaFromDollars } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import {
  quotaExpirationQueryKey,
  setBalanceExpiry,
  type BalanceSnapshot,
} from './quota-expiration'

export function WalletBalanceExpiry(props: {
  user: { id: number; username: string }
  snapshot: BalanceSnapshot
  now: number
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const id = useId()
  const client = useQueryClient()
  const [date, setDate] = useState('')
  const [amount, setAmount] = useState('')
  const [pending, setPending] = useState<
    Parameters<typeof setBalanceExpiry>[0] | null
  >(null)
  const balance = props.snapshot.balance
  const quota = amount === '' ? balance : parseQuotaFromDollars(Number(amount))
  const end = dayjs(date).add(1, 'day').startOf('day').unix()
  const invalid =
    (amount !== '' && !/^[0-9]+([.][0-9]+)?$/.test(amount)) ||
    !Number.isSafeInteger(quota) ||
    quota <= 0 ||
    quota > balance
  const mutation = useMutation({
    mutationFn: setBalanceExpiry,
    onSuccess: () => {
      setDate('')
      setAmount('')
    },
    onError: (error) =>
      handleServerError(error, t('Failed to update settings')),
    onSettled: async () => {
      setPending(null)
      await client.invalidateQueries({ queryKey: quotaExpirationQueryKey })
    },
  })
  return (
    <section className='bg-muted/30 mb-3 space-y-3 rounded-xl border p-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h3 className='text-sm font-medium'>{t('Current Balance')}</h3>
        <strong className='text-lg tabular-nums'>
          {formatQuotaWithCurrency(balance, { locale })}
        </strong>
      </div>
      {balance > 0 && (
        <>
          <div className='grid gap-3 sm:grid-cols-2'>
            <Field className='min-w-0'>
              <FieldLabel htmlFor={id}>
                {t('Amount')} ({getCurrencyLabel()})
              </FieldLabel>
              <Input
                id={id}
                type='text'
                inputMode='decimal'
                placeholder={t('Entire current balance')}
                value={amount}
                onChange={(event) => {
                  setAmount(event.target.value)
                  mutation.reset()
                }}
                aria-invalid={invalid}
                disabled={mutation.isPending}
              />
            </Field>
            <Field className='min-w-0'>
              <FieldLabel htmlFor={`${id}-date`}>{t('Expires at')}</FieldLabel>
              <Input
                type='date'
                id={`${id}-date`}
                min={dayjs.unix(props.now).format('YYYY-MM-DD')}
                value={date}
                onChange={(event) => {
                  setDate(event.target.value)
                  mutation.reset()
                }}
                disabled={mutation.isPending}
              />
            </Field>
          </div>
          <p className='text-muted-foreground text-xs leading-relaxed'>
            {t(
              'Valid through the selected local date. Later top-ups are unaffected.'
            )}
          </p>
          {invalid && (
            <p role='alert' className='text-destructive text-xs'>
              {t('Choose a future expiry and an amount within the balance.')}
            </p>
          )}
          <div className='flex flex-wrap items-center gap-3'>
            <Button
              type='button'
              size='sm'
              disabled={
                mutation.isPending ||
                invalid ||
                !date ||
                !Number.isSafeInteger(end) ||
                end <= props.now
              }
              onClick={() =>
                setPending({
                  user_id: props.user.id,
                  amount: quota,
                  expires_at: end,
                  expected: props.snapshot,
                })
              }
            >
              {t('Set balance expiry')}
            </Button>
            {mutation.isSuccess && (
              <span role='status' className='text-sm'>
                {t('Settings updated successfully')}
              </span>
            )}
          </div>
          {pending && (
            <ConfirmDialog
              open
              onOpenChange={(open) => {
                if (!open && !mutation.isPending) setPending(null)
              }}
              title={t('Set balance expiry')}
              desc={
                <>
                  <p className='break-all'>
                    {props.user.username} #{props.user.id}
                  </p>
                  <p>
                    {t('Amount')} ·{' '}
                    {formatQuotaWithCurrency(pending.amount, { locale })}
                  </p>
                  <p>
                    {t('Expires at')} · {formatTimestamp(pending.expires_at)}
                  </p>
                  <p className='mt-2'>
                    {t(
                      'This replaces expiry dates for the selected amount. Unscheduled credit is used first, then the earliest expiry. Only unused credit expires.'
                    )}
                  </p>
                </>
              }
              confirmText={t('Apply expiry')}
              isLoading={mutation.isPending}
              handleConfirm={() => mutation.mutate(pending)}
            />
          )}
        </>
      )}
    </section>
  )
}

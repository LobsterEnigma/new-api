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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import {
  backfillQuotaExpiration,
  QUOTA_EXPIRATION_MAX_DAYS,
  quotaExpirationQueryKey,
} from './quota-expiration'
import { QuotaExpirationUserSearch } from './QuotaExpirationUserSearch'

type BackfillUser = { id: number; username: string }

export function QuotaExpirationBackfill(props: {
  defaultDays: number
  disabled: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [user, setUser] = useState<BackfillUser | null>(null)
  const [days, setDays] = useState(String(props.defaultDays || 365))
  const validDays =
    /^\d+$/.test(days) &&
    Number(days) > 0 &&
    Number(days) <= QUOTA_EXPIRATION_MAX_DAYS

  const backfill = useMutation({
    mutationFn: backfillQuotaExpiration,
    onSuccess: (result) => {
      void client.invalidateQueries({ queryKey: quotaExpirationQueryKey })
      toast.success(
        t(
          'Historical top-ups updated: {{orders}}. Expired balance removed: {{amount}}.',
          {
            orders: formatNumber(result.orders, locale),
            amount: formatQuotaWithCurrency(result.quota_expired, { locale }),
          }
        )
      )
      setConfirm(false)
      setOpen(false)
      setUser(null)
    },
    onError: (error) =>
      handleServerError(
        error,
        t('Failed to apply expiry to historical top-ups')
      ),
  })

  return (
    <>
      <section className='bg-muted/30 space-y-3 rounded-lg border px-4 py-4'>
        <div>
          <h3 className='text-sm font-semibold'>
            {t('Existing top-up validity')}
          </h3>
          <p className='text-muted-foreground mt-1 text-sm'>
            {t(
              'Apply a validity period to completed top-ups that do not have an expiry yet.'
            )}
          </p>
        </div>
        <Button
          type='button'
          size='sm'
          variant='outline'
          disabled={props.disabled}
          onClick={() => setOpen(true)}
        >
          {t('Set expiry for existing top-ups')}
        </Button>
      </section>
      {open && (
        <Dialog
          open
          onOpenChange={(nextOpen) => {
            if (!nextOpen && !backfill.isPending && !confirm) setOpen(false)
          }}
          title={t('Set expiry for existing top-ups')}
          description={t(
            'Expiry is measured from each order completion date. Historical spending was not recorded by order, so current wallet balance is estimated against the newest top-ups first. Any estimated amount already past its expiry will be deducted immediately.'
          )}
        >
          <div className='space-y-4'>
            <QuotaExpirationUserSearch
              label='Choose a user (optional)'
              disabled={props.disabled || backfill.isPending}
              excludedUserIds={new Set()}
              onSelect={setUser}
            />
            {user ? (
              <div className='flex items-center justify-between gap-3 rounded-md border px-3 py-2'>
                <p className='min-w-0 truncate text-sm'>
                  {t('Selected user')}: {user.username} #{user.id}
                </p>
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  onClick={() => setUser(null)}
                  disabled={backfill.isPending}
                >
                  {t('All users')}
                </Button>
              </div>
            ) : (
              <p className='text-muted-foreground text-sm'>
                {t('No user selected. This will apply to all users.')}
              </p>
            )}
            <Field>
              <FieldLabel htmlFor='quota-expiration-backfill-days'>
                {t('Validity period (days)')}
              </FieldLabel>
              <Input
                id='quota-expiration-backfill-days'
                type='number'
                inputMode='numeric'
                min={1}
                max={QUOTA_EXPIRATION_MAX_DAYS}
                step={1}
                value={days}
                onChange={(event) => setDays(event.target.value)}
                disabled={props.disabled || backfill.isPending}
                aria-invalid={!validDays}
              />
              {!validDays && (
                <p className='text-destructive text-sm'>
                  {t('Enter a whole number from 1 to 36,500.')}
                </p>
              )}
            </Field>
            <div className='flex flex-wrap justify-end gap-2'>
              <Button
                type='button'
                variant='outline'
                onClick={() => setOpen(false)}
                disabled={backfill.isPending}
              >
                {t('Cancel')}
              </Button>
              <Button
                type='button'
                disabled={props.disabled || backfill.isPending || !validDays}
                onClick={() => setConfirm(true)}
              >
                {t('Continue')}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !backfill.isPending) setConfirm(false)
        }}
        title={t('Apply expiry to historical top-ups?')}
        desc={t(
          'This updates completed top-ups without an expiry. Any estimated remaining quota whose expiry date has passed will be removed from the wallet.'
        )}
        confirmText={t('Apply expiry')}
        isLoading={backfill.isPending}
        disabled={props.disabled || !validDays}
        handleConfirm={() =>
          backfill.mutate({ user_id: user?.id ?? 0, days: Number(days) })
        }
      />
    </>
  )
}

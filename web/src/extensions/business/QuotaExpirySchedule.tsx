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
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatTimestamp } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import {
  cancelWalletExpiry,
  getQuotaExpirySchedule,
  type ExpiryEntry,
  quotaExpirationQueryKey,
  type ExpiryCursor,
} from './quota-expiration'
import { WalletBalanceExpiry } from './WalletBalanceExpiry'

export function QuotaExpirySchedule(props: {
  user: { id: number; username: string }
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const client = useQueryClient()
  const [target, setTarget] = useState<ExpiryEntry | null>(null)
  const cancellation = useMutation({
    mutationFn: cancelWalletExpiry,
    onError: (error) =>
      handleServerError(error, t('Failed to update settings')),
    onSettled: async () => {
      setTarget(null)
      await client.invalidateQueries({ queryKey: quotaExpirationQueryKey })
    },
  })
  const schedule = useInfiniteQuery({
    queryKey: [...quotaExpirationQueryKey, 'schedule', props.user.id],
    initialPageParam: null as ExpiryCursor | null,
    queryFn: ({ pageParam }) =>
      getQuotaExpirySchedule(props.user.id, pageParam),
    getNextPageParam: (page) => (page.has_more ? page.items.at(-1) : undefined),
    refetchInterval: 60_000,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const entries = schedule.data?.pages.flatMap((page) => page.items)
  const now = schedule.data?.pages[0]?.now ?? 0
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      title={
        <span className='break-all'>
          {t('Expiry details')} · {props.user.username} #{props.user.id}
        </span>
      }
      description={t(
        'Times are local. Only the unused credit from each top-up expires. Spending uses the earliest expiry first.'
      )}
      footer={
        <Button
          type='button'
          variant='outline'
          disabled={schedule.isFetching}
          onClick={() => void schedule.refetch()}
        >
          {t('Refresh')}
        </Button>
      }
    >
      {schedule.isPending && <LoadingState size='sm' inline />}
      {schedule.isError && (
        <ErrorState
          className='min-h-32'
          onRetry={() => void schedule.refetch()}
        />
      )}
      {schedule.isSuccess && (
        <WalletBalanceExpiry
          user={props.user}
          snapshot={schedule.data.pages[0].snapshot}
          now={now}
        />
      )}
      {schedule.isSuccess && entries?.length === 0 && (
        <EmptyState
          className='min-h-32'
          title={t('No remaining credit with an expiry date.')}
        />
      )}
      {schedule.isSuccess && !!entries?.length && (
        <ol className='divide-y'>
          {entries.map((row) => (
            <li key={row.id} className='space-y-2 py-4 first:pt-0'>
              <div className='flex flex-wrap justify-between gap-2'>
                <div>
                  <p className='text-muted-foreground text-xs'>
                    {t('Expires at')}
                  </p>
                  <p className='font-medium tabular-nums'>
                    {formatTimestamp(row.quota_expires_at)}
                  </p>
                  {row.quota_expires_at <= now && (
                    <p className='text-destructive text-xs'>{t('Expired')}</p>
                  )}
                </div>
                <div>
                  <p className='text-muted-foreground text-xs'>
                    {t('Credit remaining')}
                  </p>
                  <p className='font-semibold tabular-nums'>
                    {formatQuotaWithCurrency(row.quota_remaining, { locale })}
                  </p>
                </div>
              </div>
              <div className='text-muted-foreground flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs'>
                {row.manual ? (
                  <span>{t('Manual balance expiry')}</span>
                ) : (
                  <>
                    <span>
                      {t('Top-up time')} · {formatTimestamp(row.complete_time)}
                    </span>
                    <span className='break-all'>#{row.trade_no}</span>
                  </>
                )}
              </div>
              {row.quota_expires_at > now && (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={cancellation.isPending}
                  onClick={() => setTarget(row)}
                >
                  {t('Remove expiry')}
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
      {schedule.hasNextPage && !schedule.isError && (
        <Button
          type='button'
          variant='outline'
          disabled={schedule.isFetching}
          onClick={() => void schedule.fetchNextPage()}
        >
          {t('Load more')}
        </Button>
      )}
      {target && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open && !cancellation.isPending) setTarget(null)
          }}
          title={t('Remove expiry')}
          desc={
            <>
              <p className='break-all'>
                {props.user.username} #{props.user.id}
              </p>
              <p className='break-all'>
                {target.manual
                  ? t('Manual balance expiry')
                  : `#${target.trade_no}`}
              </p>
              <p>
                {t('Credit remaining')} ·{' '}
                {formatQuotaWithCurrency(target.quota_remaining, { locale })}
              </p>
              <p>
                {t('Expires at')} · {formatTimestamp(target.quota_expires_at)}
              </p>
              <p className='mt-2'>
                {t(
                  'Only this expiry date will be removed. The wallet balance and other expiry dates will stay the same.'
                )}
              </p>
            </>
          }
          confirmText={t('Remove expiry')}
          cancelBtnText={t('Back')}
          isLoading={cancellation.isPending}
          handleConfirm={() =>
            cancellation.mutate({
              user_id: props.user.id,
              id: target.id,
              quota_remaining: target.quota_remaining,
              quota_expires_at: target.quota_expires_at,
            })
          }
        />
      )}
    </Dialog>
  )
}

/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or (at your
option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQuery } from '@tanstack/react-query'
import { Gift, TicketCheck } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { formatTimestamp } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import { getPurchaseGiftClaims, purchaseGiftClaimsQueryKey } from '../api'

export function PurchaseGiftCodesCenter() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const userId = useAuthStore((state) => state.auth.user?.id)
  const sid = useAuthStore((state) => state.auth.session?.sid)
  if (!userId) return null

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={t('My purchase gift codes')}
      description={t(
        'Codes from completed qualifying purchases are saved here for your account.'
      )}
      trigger={
        <Button variant='outline'>
          <TicketCheck aria-hidden='true' />
          {t('My gift codes')}
        </Button>
      }
      contentClassName='sm:max-w-2xl'
      bodyClassName='space-y-3'
    >
      {open && <PurchaseGiftCodes userId={userId} sid={sid} />}
    </Dialog>
  )
}

function PurchaseGiftCodes(props: { userId: number; sid?: string }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: purchaseGiftClaimsQueryKey(props.userId, props.sid),
    queryFn: ({ signal }) => getPurchaseGiftClaims(signal),
    gcTime: 0,
    meta: { errorToast: false },
  })

  if (query.isPending) {
    return <LoadingState size='sm' inline message={t('Loading...')} />
  }
  if (query.isError) {
    return (
      <ErrorState className='min-h-40' onRetry={() => void query.refetch()} />
    )
  }
  if (!query.data.length) {
    return (
      <EmptyState
        icon={TicketCheck}
        className='min-h-40'
        title={t('No purchase gift codes yet')}
        description={t(
          'Codes appear here after a qualifying purchase is completed.'
        )}
      />
    )
  }

  return (
    <ul className='space-y-3'>
      {query.data.map((item) => (
        <li
          key={item.id}
          className='bg-card min-w-0 rounded-xl border p-3 sm:p-4'
        >
          <div className='flex items-start justify-between gap-3'>
            <div className='min-w-0 wrap-anywhere'>
              <h3 className='font-semibold'>{item.label}</h3>
              {item.description && (
                <p className='text-muted-foreground mt-1 text-sm leading-relaxed'>
                  {item.description}
                </p>
              )}
            </div>
            <Gift
              aria-hidden='true'
              className='text-primary mt-0.5 size-4 shrink-0'
            />
          </div>

          <div className='bg-muted/40 mt-3 flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-2 sm:px-3'>
            <code className='min-w-0 flex-1 font-mono text-sm font-semibold tracking-wide wrap-anywhere'>
              {item.code}
            </code>
            <CopyButton
              value={item.code}
              variant='outline'
              size='sm'
              aria-label={t('Copy gift code')}
            />
          </div>

          <div className='text-muted-foreground mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs'>
            <span>{formatTimestamp(item.created_at)}</span>
            {item.order_ref && (
              <span className='break-all'>
                {t('Order')}: {item.order_ref}
              </span>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}

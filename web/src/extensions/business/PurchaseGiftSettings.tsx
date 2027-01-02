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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatLocalCurrencyAmount,
  formatQuotaWithCurrency,
} from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import {
  clearPurchaseGiftCodes,
  getPurchaseGiftCampaigns,
  purchaseGiftQueryKey,
  type PurchaseGiftCampaign,
} from './purchase-gift-admin'
import { PurchaseGiftCampaignForm } from './PurchaseGiftCampaignForm'
import { PurchaseGiftCodeImport } from './PurchaseGiftCodeImport'

type Selection =
  | { mode: 'edit'; campaign?: PurchaseGiftCampaign }
  | { mode: 'import'; id: number }
  | { mode: 'clear'; id: number }

export function PurchaseGiftSettings(props: {
  disabled: boolean
  pluginId?: string
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [selection, setSelection] = useState<Selection | null>(null)
  const client = useQueryClient()
  const campaigns = useQuery({
    queryKey: [...purchaseGiftQueryKey, 'admin'],
    queryFn: () => getPurchaseGiftCampaigns(props.pluginId),
  })
  const clear = useMutation({
    mutationFn: clearPurchaseGiftCodes,
    onSuccess: (result) => {
      void client.invalidateQueries({ queryKey: purchaseGiftQueryKey })
      toast.success(
        t('Unused codes removed: {{countLabel}}', {
          countLabel: formatNumber(result.deleted, locale),
        })
      )
      setSelection(null)
    },
    onError: (error) =>
      handleServerError(error, t('Failed to update settings')),
  })

  if (campaigns.isPending) return <LoadingState size='sm' inline />
  if (campaigns.isError) {
    return (
      <ErrorState
        className='min-h-32'
        onRetry={() => void campaigns.refetch()}
      />
    )
  }

  let title = t('Purchase gift campaigns')
  if (props.pluginId === 'first-topup') title = t('First top-up rewards')
  else if (props.pluginId === 'level-campaigns') title = t('Level campaigns')

  return (
    <section className='bg-muted/30 space-y-3 rounded-lg border px-4 py-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h3 className='text-sm font-semibold'>
          {title}
        </h3>
        <Button
          size='sm'
          variant='outline'
          disabled={props.disabled}
          onClick={() => setSelection({ mode: 'edit' })}
        >
          {t('Add purchase gift campaign')}
        </Button>
      </div>
      {campaigns.data.length === 0 ? (
        <EmptyState
          title={t('No purchase gift campaigns yet')}
          className='min-h-24 py-4'
        />
      ) : (
        <ul className='bg-background divide-y rounded-md border'>
          {campaigns.data.map((item) => {
            let purchaseLabel = t('Subscription plan #{{id}}', {
              id: formatNumber(item.campaign.plan_id, locale),
            })
            if (item.campaign.kind === 'topup') {
              if (item.campaign.trigger === 'payment_amount') {
                purchaseLabel = t('Payment amount: {{amount}}', {
                  amount: formatLocalCurrencyAmount(
                    item.campaign.target_amount_cents / 100,
                    { locale }
                  ),
                })
              } else {
                purchaseLabel = t('Wallet credit: {{amount}}', {
                  amount: formatQuotaWithCurrency(item.campaign.target_quota, {
                    locale,
                  }),
                })
              }
            }
            return (
              <li key={item.campaign.id} className='space-y-2 px-3 py-3'>
                <div className='flex flex-wrap items-center gap-2'>
                  <p className='max-w-full text-sm font-medium break-words'>
                    {item.campaign.label}
                  </p>
                  <Badge
                    variant={item.campaign.enabled ? 'default' : 'secondary'}
                  >
                    {item.campaign.enabled ? t('Enabled') : t('Disabled')}
                  </Badge>
                </div>
                {item.campaign.description && (
                  <p className='text-muted-foreground text-sm break-words'>
                    {item.campaign.description}
                  </p>
                )}
                <div className='text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs'>
                  <span>{purchaseLabel}</span>
                  <span>
                    {t('Available codes: {{countLabel}}', {
                      countLabel: formatNumber(item.available_codes, locale),
                    })}
                  </span>
                  <span>
                    {t('Issued codes: {{countLabel}}', {
                      countLabel: formatNumber(item.claimed_codes, locale),
                    })}
                  </span>
                  {item.sold_out_orders > 0 && (
                    <span>
                      {t('Orders after stock ran out: {{countLabel}}', {
                        countLabel: formatNumber(item.sold_out_orders, locale),
                      })}
                    </span>
                  )}
                </div>
                <div className='flex flex-wrap gap-2'>
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={props.disabled}
                    onClick={() =>
                      setSelection({ mode: 'edit', campaign: item.campaign })
                    }
                  >
                    {t('Edit')}
                  </Button>
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={props.disabled}
                    onClick={() =>
                      setSelection({ mode: 'import', id: item.campaign.id })
                    }
                  >
                    {t('Import gift codes')}
                  </Button>
                  {item.available_codes > 0 && (
                    <Button
                      size='sm'
                      variant='ghost'
                      disabled={props.disabled}
                      onClick={() =>
                        setSelection({ mode: 'clear', id: item.campaign.id })
                      }
                    >
                      {t('Clear unused codes')}
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {selection?.mode === 'edit' && (
        <PurchaseGiftCampaignForm
          campaign={selection.campaign}
          disabled={props.disabled}
          pluginId={props.pluginId}
          onClose={() => setSelection(null)}
        />
      )}
      {selection?.mode === 'import' && (
        <PurchaseGiftCodeImport
          campaignID={selection.id}
          disabled={props.disabled}
          onClose={() => setSelection(null)}
        />
      )}
      {selection?.mode === 'clear' && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open && !clear.isPending) setSelection(null)
          }}
          title={t('Clear unused codes')}
          desc={t(
            'Codes already issued to customers will remain available to them.'
          )}
          confirmText={t('Clear unused codes')}
          destructive
          isLoading={clear.isPending}
          disabled={props.disabled}
          handleConfirm={() => clear.mutate(selection.id)}
        />
      )}
    </section>
  )
}

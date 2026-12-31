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
import { Gift } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { IconBadge } from '@/components/ui/icon-badge'
import { toIntlLocale } from '@/i18n/languages'
import { formatLocalCurrencyAmount } from '@/lib/currency'
import { formatNumber } from '@/lib/format'

import type { PurchaseGiftOffer } from '../api'

type PurchaseGiftOfferListProps = {
  offers: PurchaseGiftOffer[]
  kind: PurchaseGiftOffer['kind']
  planId?: number
  planTitle?: string
}

export function PurchaseGiftOfferList(props: PurchaseGiftOfferListProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const offers = props.offers.filter((offer) => {
    if (offer.kind !== props.kind) return false
    if (props.kind === 'subscription') return offer.plan_id === props.planId
    return true
  })

  if (offers.length === 0) return null

  return (
    <section
      aria-label={t('Purchase gifts')}
      className='border-primary/20 bg-primary/[0.035] rounded-xl border p-3 sm:p-3.5'
    >
      <div className='flex items-start gap-2.5'>
        <IconBadge tone='primary' size='sm' className='mt-0.5'>
          <Gift />
        </IconBadge>
        <div className='min-w-0 flex-1'>
          <h4 className='text-sm font-semibold'>{t('Purchase gifts')}</h4>
          <ul className='mt-2 space-y-2.5'>
            {offers.map((offer) => (
              <li key={offer.id} className='min-w-0 wrap-anywhere'>
                <p className='text-sm font-medium'>{offer.label}</p>
                {offer.description && (
                  <p className='text-muted-foreground mt-0.5 text-xs leading-relaxed'>
                    {offer.description}
                  </p>
                )}
                {props.kind === 'topup' &&
                  offer.trigger === 'payment_amount' &&
                  offer.target_amount_cents != null && (
                    <p className='text-muted-foreground mt-1 text-xs'>
                      {t('For a completed top-up paid exactly {{amount}}.', {
                        amount: formatLocalCurrencyAmount(
                          offer.target_amount_cents / 100,
                          { locale }
                        ),
                      })}
                    </p>
                  )}
                {props.kind === 'topup' &&
                  offer.trigger !== 'payment_amount' &&
                  offer.target_quota != null && (
                    <p className='text-muted-foreground mt-1 text-xs'>
                      {t(
                        'For a completed top-up that credits exactly {{quota}} quota units.',
                        { quota: formatNumber(offer.target_quota, locale) }
                      )}
                    </p>
                  )}
                {props.kind === 'subscription' && (
                  <p className='text-muted-foreground mt-1 text-xs'>
                    {t('For the {{plan}} subscription plan.', {
                      plan: props.planTitle || `#${props.planId}`,
                    })}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <p className='text-muted-foreground mt-2 text-xs'>
            {t(
              'A successful matching order receives one code while supplies last.'
            )}
          </p>
        </div>
      </div>
    </section>
  )
}

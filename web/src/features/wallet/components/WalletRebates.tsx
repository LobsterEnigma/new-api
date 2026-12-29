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
import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { getWalletRebates } from '@/features/rewards/api'
import { useRewardFormat } from '@/features/rewards/hooks/use-reward-format'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatTimestamp } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

export function WalletRebates() {
  const { t, i18n } = useTranslation()
  const { percent } = useRewardFormat()
  const userId = useAuthStore((s) => s.auth.user?.id ?? 0)
  const query = useQuery({
    queryKey: ['rewards', userId, 'rebates'],
    queryFn: () => getWalletRebates(userId),
    enabled: userId > 0,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    meta: { errorToast: false },
  })
  if (!query.isFetchedAfterMount || query.isError || !query.data?.length) {
    return null
  }

  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  // Keep spend and the threshold distinct even when one quota unit is missing.
  const quota = (value: number) =>
    formatQuotaWithCurrency(value, {
      locale,
      digitsLarge: 8,
      digitsSmall: 8,
      abbreviate: false,
    })

  return (
    <section
      aria-label={t('Active rebates')}
      className='w-full rounded-lg border px-3 sm:px-5'
    >
      <div className='flex items-center justify-between gap-2 pt-2'>
        <h3 className='text-sm font-semibold'>{t('Active rebates')}</h3>
        <Button
          type='button'
          variant='ghost'
          size='icon-sm'
          aria-label={t('Refresh')}
          title={t('Refresh')}
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw aria-hidden='true' />
        </Button>
      </div>
      <div className='divide-y'>
        {query.data.map((campaign) => {
          const spend = campaign.spend ?? 0
          const remaining = campaign.threshold - spend
          const progress = t('Net spend: {{spend}} / {{threshold}}', {
            spend: quota(spend),
            threshold: quota(campaign.threshold),
          })
          const cap = campaign.rebate_cap ?? 0
          const fixed = cap > 0 ? Math.min(campaign.fixed, cap) : campaign.fixed
          return (
            <article
              key={campaign.id}
              aria-label={campaign.title}
              className='grid min-w-0 grid-cols-1 gap-3 py-3 text-xs wrap-anywhere md:grid-cols-3 md:items-center md:gap-6'
            >
              <div className='flex flex-col gap-1'>
                <h4 className='text-sm font-semibold'>{campaign.title}</h4>
                <p>
                  {t('Rebate: {{reward}}', {
                    reward: fixed ? quota(fixed) : percent(campaign.rate_bps),
                  })}
                </p>
                <p className='text-muted-foreground'>
                  {t('Ends {{time}}', {
                    time: formatTimestamp(campaign.end_at),
                  })}
                </p>
              </div>
              <div className='flex flex-col gap-1.5 tabular-nums'>
                <p className='text-muted-foreground'>
                  {t('Spend groups: {{groups}}', {
                    groups:
                      campaign.spend_groups?.join(', ') || t('All Groups'),
                  })}
                </p>
                <p>{progress}</p>
                <Progress
                  aria-label={t('Net spend')}
                  aria-valuetext={progress}
                  value={
                    remaining > 0
                      ? Math.max(0, (spend / campaign.threshold) * 100)
                      : 100
                  }
                />
                <p className='font-medium'>
                  {remaining > 0
                    ? t('{{amount}} more to qualify', {
                        amount: quota(remaining),
                      })
                    : t('Threshold met')}
                </p>
              </div>
              <div className='flex flex-col gap-1 md:items-end'>
                <span className='text-muted-foreground'>
                  {t('Estimated rebate')}
                </span>
                <output
                  aria-label={t('Estimated rebate')}
                  className='text-xl font-semibold tabular-nums'
                >
                  {quota(campaign.estimated_rebate ?? 0)}
                </output>
                <p className='text-muted-foreground'>
                  {t('Rebate cap per user: {{cap}}', {
                    cap: cap > 0 ? quota(cap) : t('Unlimited'),
                  })}
                </p>
              </div>
            </article>
          )
        })}
      </div>
      <p className='text-muted-foreground pb-3 text-xs leading-relaxed'>
        {t(
          'Reach the threshold for one automatic rebate at the end. Only logged usage minus refunds posted during the campaign counts.'
        )}
      </p>
    </section>
  )
}

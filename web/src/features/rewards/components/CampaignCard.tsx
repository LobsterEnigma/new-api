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
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { formatTimestamp } from '@/lib/format'

import { useRewardFormat } from '../hooks/use-reward-format'
import type { Campaign } from '../types'
import { ClaimReward } from './ClaimReward'
import { SpendProgress } from './SpendProgress'

type Props = { campaign: Campaign; now: number; onRefresh: () => void }

function Rebate(props: { campaign: Campaign }) {
  const { t } = useTranslation()
  const { quota, percent } = useRewardFormat()
  const c = props.campaign
  const cap = c.rebate_cap ?? 0
  const fixed = cap > 0 ? Math.min(c.fixed, cap) : c.fixed
  return (
    <>
      <p className='font-semibold'>
        {t('Rebate: {{reward}}', {
          reward: fixed ? quota(fixed) : percent(c.rate_bps),
        })}
      </p>
      <p className='text-xs'>
        {t('Rebate cap per user: {{cap}}', {
          cap: cap > 0 ? quota(cap) : t('Unlimited'),
        })}
      </p>
      <SpendProgress campaign={c} />
      <p className='text-muted-foreground text-xs leading-relaxed'>
        {t(
          'Reach the threshold for one automatic rebate at the end. Only logged usage minus refunds posted during the campaign counts.'
        )}
      </p>
      {c.settled && <Badge>{t('Settled')}</Badge>}
    </>
  )
}
export function CampaignCard(props: Props) {
  const { t } = useTranslation()
  const { quota } = useRewardFormat()
  const c = props.campaign
  const active = c.enabled && props.now >= c.start_at && props.now < c.end_at
  let status = t('In progress')
  if (!c.enabled) status = t('Disabled')
  else if (props.now < c.start_at) status = t('Upcoming')
  else if (props.now >= c.end_at) status = t('Ended')
  return (
    <article aria-label={c.title} className='min-w-0 wrap-anywhere'>
      <Card className='gap-3 px-4'>
        <div className='flex items-center justify-between gap-2'>
          <h3 className='text-base font-semibold'>{c.title}</h3>
          <Badge variant='secondary'>{status}</Badge>
        </div>
        <p className='text-muted-foreground text-xs'>
          {formatTimestamp(c.start_at)} – {formatTimestamp(c.end_at)}
        </p>

        {c.kind === 'rebate' && <Rebate campaign={c} />}
        {c.kind === 'gift' && (
          <>
            <p className='font-semibold'>{quota(c.fixed)}</p>
            <p className='text-muted-foreground text-xs'>
              {t('One-time gift for selected users. Free, no draw required.')}
            </p>
          </>
        )}
        {c.kind === 'draw' && (
          <>
            <p className='text-muted-foreground text-xs leading-relaxed'>
              {t(
                'Prize eligibility and chances may vary by account. A prize is not guaranteed.'
              )}
            </p>
            <SpendProgress campaign={c} />
            <ul className='bg-muted/50 space-y-1.5 rounded-lg p-3'>
              {Object.entries(c.prizes).map(([tier, p]) => (
                <li
                  key={tier}
                  className='flex flex-wrap justify-between gap-x-2'
                >
                  <span>{p.name}</span>
                  <span className='font-medium tabular-nums'>
                    {quota(p.quota)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {(c.kind === 'draw' || (c.kind === 'gift' && !c.cost)) && (
          <ClaimReward
            campaign={c}
            active={active}
            onRefresh={props.onRefresh}
          />
        )}
      </Card>
    </article>
  )
}

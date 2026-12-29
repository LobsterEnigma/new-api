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

import { Progress } from '@/components/ui/progress'

import { useRewardFormat } from '../hooks/use-reward-format'
import type { Campaign } from '../types'

function SpendGoal(props: {
  label?: string
  spend: number
  threshold: number
}) {
  const { t } = useTranslation()
  const { wallet } = useRewardFormat()
  const amounts = {
    spend: wallet(props.spend),
    threshold: wallet(props.threshold),
  }
  return (
    <div className='space-y-1 text-xs'>
      {props.label && <p className='font-medium'>{props.label}</p>}
      <p>
        {props.label
          ? t('Campaign net spend: {{spend}} / {{threshold}}', amounts)
          : t('Net spend: {{spend}} / {{threshold}}', amounts)}
      </p>
      <Progress
        aria-label={props.label ?? t('Net spend')}
        value={Math.min(
          100,
          Math.max(0, (props.spend / props.threshold) * 100)
        )}
      />
    </div>
  )
}

export function SpendProgress(props: { campaign: Campaign }) {
  const { t } = useTranslation()
  const { count } = useRewardFormat()
  const c = props.campaign
  const spend = c.spend ?? 0
  const entry = c.draw_threshold ?? 0
  const free = c.free_threshold ?? 0
  if (c.kind === 'draw' && !entry && !free) return null
  return (
    <>
      <p className='text-xs'>
        {t('Spend groups: {{groups}}', {
          groups: c.spend_groups?.join(', ') || t('All Groups'),
        })}
      </p>
      {c.kind === 'rebate' && (
        <SpendGoal spend={spend} threshold={c.threshold} />
      )}
      {entry > 0 && (
        <SpendGoal
          label={t('Draw entry threshold')}
          spend={spend}
          threshold={entry}
        />
      )}
      {free > 0 && (
        <>
          <SpendGoal
            label={t('Free draw threshold')}
            spend={spend}
            threshold={free}
          />
          <p className='text-muted-foreground text-xs'>
            {c.free_limit
              ? t('Once you qualify, up to {{limit}} of your draws are free.', {
                  limit: count(c.free_limit),
                })
              : t('Once you qualify, all remaining draws are free.')}
          </p>
        </>
      )}
    </>
  )
}

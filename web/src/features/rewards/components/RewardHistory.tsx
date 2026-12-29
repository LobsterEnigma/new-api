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

import { EmptyState } from '@/components/empty-state'
import { formatTimestamp } from '@/lib/format'

import { useRewardFormat } from '../hooks/use-reward-format'
import type { Entry } from '../types'

export function RewardHistory(props: { entries: Entry[] }) {
  const { t } = useTranslation()
  const { quota, wallet } = useRewardFormat()
  if (!props.entries.length) return <EmptyState title={t('No Data')} />
  return (
    <ul className='divide-y'>
      {props.entries.map((entry) => (
        <li
          key={`${entry.campaign_id}-${entry.id}`}
          className='flex flex-wrap justify-between gap-2 py-3 wrap-anywhere'
        >
          <div className='min-w-0'>
            <h3 className='font-medium'>{entry.title}</h3>
            <p className='text-muted-foreground text-xs'>
              {formatTimestamp(entry.created_at)}
            </p>
          </div>
          <div className='min-w-0 sm:text-end'>
            <p>
              {entry.reward
                ? `${entry.prize} +${entry.kind === 'rebate' ? wallet(entry.reward) : quota(entry.reward)}`
                : t('No prize')}
            </p>
            {entry.kind === 'draw' && (
              <p className='text-muted-foreground text-xs'>
                {t('Per draw: {{cost}}', { cost: quota(entry.cost) })}
              </p>
            )}
            {entry.kind === 'rebate' && (
              <p className='text-muted-foreground text-xs'>
                {t('Net spend')}: {wallet(entry.spend)}
              </p>
            )}
            {entry.kind === 'gift' && (
              <p className='text-muted-foreground text-xs'>{t('Gift')}</p>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}

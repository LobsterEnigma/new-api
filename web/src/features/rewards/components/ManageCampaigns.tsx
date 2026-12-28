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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatTimestamp } from '@/lib/format'

import type { Campaign } from '../types'
import { CampaignEditor } from './CampaignEditor'

type Props = { campaigns: Campaign[]; now: number; onRefresh: () => void }
export function ManageCampaigns(props: Props) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<Campaign | 'new' | null>(null)
  const kind = { draw: t('Random draw'), gift: t('Gift'), rebate: t('Rebate') }
  return (
    <div className='space-y-3'>
      <Button className='w-full sm:w-auto' onClick={() => setEditing('new')}>
        {t('Create campaign')}
      </Button>
      {!props.campaigns.length && (
        <EmptyState title={t('No campaigns available')} />
      )}
      <ul className='divide-y'>
        {props.campaigns.map((c) => (
          <li
            key={c.id}
            className='flex items-center justify-between gap-3 py-3'
          >
            <div className='min-w-0 space-y-1.5 wrap-anywhere'>
              <h3 className='font-medium'>{c.title}</h3>
              <div className='flex flex-wrap items-center gap-2 text-xs'>
                <Badge variant='secondary'>{kind[c.kind]}</Badge>
                {c.enabled ? t('Enabled') : t('Disabled')}
                {c.settled && <Badge>{t('Settled')}</Badge>}
              </div>
              <p className='text-muted-foreground text-xs'>
                {formatTimestamp(c.start_at)} – {formatTimestamp(c.end_at)}
              </p>
            </div>
            <Button
              disabled={c.settled}
              size='sm'
              variant='outline'
              onClick={() => setEditing(c)}
            >
              {t('Edit')}
            </Button>
          </li>
        ))}
      </ul>
      {editing && (
        <CampaignEditor
          campaign={editing === 'new' ? undefined : editing}
          now={props.now}
          onRefresh={props.onRefresh}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}

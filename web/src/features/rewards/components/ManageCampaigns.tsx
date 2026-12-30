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
import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatTimestamp } from '@/lib/format'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { deleteCampaign } from '../api'
import type { Campaign } from '../types'
import { CampaignEditor } from './CampaignEditor'

type Props = {
  kinds?: Campaign['kind'][]
  campaigns: Campaign[]
  now: number
  onRefresh: () => void
}
export function ManageCampaigns(props: Props) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<Campaign | 'new' | null>(null)
  const [target, setTarget] = useState<Campaign | null>(null)
  const client = useQueryClient()
  const remove = useMutation({
    mutationFn: deleteCampaign,
    retry: false,
    meta: { errorToast: false },
    onSuccess: async () => {
      toast.success(t('Deleted successfully'))
      setTarget(null)
      props.onRefresh()
      await client.invalidateQueries({ queryKey: ['rewards'] })
    },
  })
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
            <div className='flex shrink-0 flex-col gap-2 sm:flex-row'>
              <Button
                disabled={c.settled || remove.isPending}
                size='sm'
                variant='outline'
                onClick={() => setEditing(c)}
              >
                {t('Edit')}
              </Button>
              <Button
                size='sm'
                variant='outline'
                className='text-destructive'
                disabled={remove.isPending}
                onClick={() => {
                  remove.reset()
                  setTarget(c)
                }}
              >
                {t('Delete')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {target && (
        <ConfirmDialog
          open
          destructive
          title={t('Delete campaign?')}
          desc={
            <div className='space-y-2 wrap-anywhere'>
              <p className='text-foreground font-medium'>
                {target.title} (#{target.id})
              </p>
              <p>
                {t(
                  'This cannot be undone. Past draws and credited rewards will be kept.'
                )}
              </p>
              {target.kind === 'rebate' && !target.settled && (
                <p className='text-destructive'>
                  {t('Unpaid rebates will be canceled.')}
                </p>
              )}
            </div>
          }
          confirmText={t('Delete')}
          isLoading={remove.isPending}
          onOpenChange={(open) => {
            if (!open && !remove.isPending) setTarget(null)
          }}
          handleConfirm={() => remove.mutate(target)}
        >
          {remove.isError && (
            <p role='alert' className='text-destructive text-sm wrap-anywhere'>
              {getServerErrorMessage(remove.error)}
            </p>
          )}
        </ConfirmDialog>
      )}
      {editing && (
        <CampaignEditor
          kinds={props.kinds}
          campaign={editing === 'new' ? undefined : editing}
          now={props.now}
          onRefresh={props.onRefresh}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}

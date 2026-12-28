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
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { claim } from '../api'
import { useRewardFormat } from '../hooks/use-reward-format'
import type { Campaign } from '../types'

type Props = { campaign: Campaign; active: boolean; onRefresh: () => void }
export function ClaimReward(props: Props) {
  const { t } = useTranslation()
  const { quota } = useRewardFormat()
  const c = props.campaign
  const [confirm, setConfirm] = useState(false)
  const client = useQueryClient()
  const requestId = useRef<string | null>(null)
  const mutation = useMutation({
    mutationFn: () => {
      // Keep the key across ambiguous failures so a retry cannot spend another attempt.
      requestId.current ??= crypto.randomUUID()
      return claim(c, requestId.current)
    },
    meta: { errorToast: false },
    onError: () => setConfirm(false),
    onSuccess: async () => {
      setConfirm(false)
      requestId.current = null
      props.onRefresh()
      await client.invalidateQueries({ queryKey: ['rewards'] })
    },
  })

  const gift = c.kind === 'gift'
  const limit = gift ? 1 : c.draw_limit
  const claimed = gift && mutation.isSuccess
  const remaining = claimed ? 0 : Math.max(0, limit - (c.used ?? 0))
  const disabled = !props.active || !remaining || mutation.isPending
  const paid = c.cost > 0
  let label = paid ? t('Paid draw') : t('Free draw')
  if (gift) label = remaining ? t('Claim gift') : t('Claimed')
  return (
    <>
      {!gift && (
        <div className='flex flex-wrap justify-between gap-x-2 text-xs'>
          <span className='font-medium'>
            {t('Per draw: {{cost}}', { cost: quota(c.cost) })}
          </span>
          <span>
            {t('Draws left: {{remaining}} / {{limit}}', { remaining, limit })}
          </span>
        </div>
      )}
      <Button
        disabled={disabled}
        onClick={() => (paid ? setConfirm(true) : mutation.mutate())}
      >
        {mutation.isPending ? t('Processing...') : label}
      </Button>
      {mutation.isError && (
        <p role='alert' className='text-destructive'>
          {getServerErrorMessage(mutation.error)}
        </p>
      )}
      {mutation.isSuccess && (
        <p role='status' className='bg-muted rounded-lg p-3 font-medium'>
          {mutation.data.reward > 0
            ? `${mutation.data.prize} +${quota(mutation.data.reward)}`
            : t('No prize')}
        </p>
      )}
      {paid && (
        <ConfirmDialog
          open={confirm}
          onOpenChange={(open) => {
            if (!mutation.isPending) setConfirm(open)
          }}
          title={t('Confirm paid draw')}
          desc={
            <div className='space-y-2 wrap-anywhere'>
              <strong>{c.title}</strong>
              <p>
                {t(
                  'Your wallet will be charged {{cost}} for one draw, even if you win nothing.',
                  { cost: quota(c.cost) }
                )}
              </p>
            </div>
          }
          confirmText={t('Confirm and draw')}
          disabled={disabled}
          isLoading={mutation.isPending}
          handleConfirm={() => mutation.mutate()}
        />
      )}
    </>
  )
}

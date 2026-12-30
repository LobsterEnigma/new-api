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
import {
  getServerErrorMessage,
  getServerErrorStatus,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { claim } from '../api'
import { useRewardFormat } from '../hooks/use-reward-format'
import type { Campaign } from '../types'

type Props = { campaign: Campaign; active: boolean; onRefresh: () => void }
export function ClaimReward(props: Props) {
  const { t } = useTranslation()
  const { count, quota } = useRewardFormat()
  const c = props.campaign
  const cost = c.effective_cost ?? c.cost
  const [quote, setQuote] = useState<number | null>(null)
  if (quote !== null && quote !== cost) setQuote(null)
  const client = useQueryClient()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const refreshResults = () =>
    client.invalidateQueries({
      queryKey: ['rewards', userId, 'self'],
      exact: false,
    })
  const requestId = useRef<string | null>(null)
  const mutation = useMutation({
    mutationFn: (expectedCost: number) => {
      // Keep the key across ambiguous failures so a retry cannot spend another attempt.
      requestId.current ??= crypto.randomUUID()
      return claim(c, requestId.current, expectedCost)
    },
    meta: { errorToast: false },
    retry: false,
    onError: async (error) => {
      setQuote(null)
      if (getServerErrorStatus(error) === 429) return
      // A refund or a concurrent draw can change eligibility or the quoted price.
      if (c.draw_threshold || c.free_threshold) {
        await refreshResults()
      }
    },
    onSuccess: async (entry, expectedCost) => {
      setQuote(null)
      requestId.current = null
      // A free miss changes the attempt count, not the balance or rebate spend.
      if ((entry.cost ?? expectedCost) > 0 || entry.reward > 0) {
        props.onRefresh()
      }
      await refreshResults()
    },
  })

  const gift = c.kind === 'gift'
  const limit = gift ? 1 : c.draw_limit
  const claimed = gift && mutation.isSuccess
  const remaining = claimed ? 0 : Math.max(0, limit - (c.used ?? 0))
  const spend = c.spend ?? 0
  const blocked = !!c.draw_threshold && spend < c.draw_threshold
  const disabled = !props.active || !remaining || blocked || mutation.isPending
  const paid = cost > 0
  const freeLimit = c.free_limit || limit
  const freeRemaining =
    props.active && !paid && c.free_threshold && spend >= c.free_threshold
      ? Math.max(0, Math.min(remaining, freeLimit - (c.free_used ?? 0)))
      : 0
  let label = paid ? t('Paid draw') : t('Free draw')
  if (gift) label = remaining ? t('Claim gift') : t('Claimed')
  return (
    <>
      {!gift && (
        <div className='flex flex-wrap justify-between gap-x-2 text-xs'>
          <span className='font-medium'>
            {t('Per draw: {{cost}}', { cost: quota(cost) })}
          </span>
          <span>
            {t('Draws left: {{remaining}} / {{limit}}', {
              remaining: count(remaining),
              limit: count(limit),
            })}
          </span>
          {!!c.free_threshold && (
            <span>
              {t('Free draws available: {{remaining}}', {
                remaining: count(freeRemaining),
              })}
            </span>
          )}
        </div>
      )}
      <Button
        disabled={disabled}
        onClick={() => (paid ? setQuote(cost) : mutation.mutate(cost))}
      >
        {mutation.isPending ? t('Processing...') : label}
      </Button>
      {mutation.isError && (
        <p role='alert' className='text-destructive'>
          {getServerErrorStatus(mutation.error) === 429
            ? t('Too many requests')
            : getServerErrorMessage(mutation.error)}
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
          open={quote === cost}
          onOpenChange={(open) => {
            if (!mutation.isPending && !open) setQuote(null)
          }}
          title={t('Confirm paid draw')}
          desc={
            <div className='space-y-2 wrap-anywhere'>
              <strong>{c.title}</strong>
              <p>
                {t(
                  'Your wallet will be charged {{cost}} for one draw, even if you win nothing.',
                  { cost: quota(cost) }
                )}
              </p>
            </div>
          }
          confirmText={t('Confirm and draw')}
          disabled={disabled}
          isLoading={mutation.isPending}
          handleConfirm={() => mutation.mutate(cost)}
        />
      )}
    </>
  )
}

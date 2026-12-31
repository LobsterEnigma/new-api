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
import { z } from 'zod'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

const offerSchema = z.object({
  id: z.number().int().positive(),
  kind: z.enum(['topup', 'subscription']),
  trigger: z.string(),
  target_quota: z.number().int().positive().optional(),
  target_amount_cents: z.number().int().positive().optional(),
  plan_id: z.number().int().positive().optional(),
  label: z.string(),
  description: z.string(),
})

const publicResponseSchema = z.object({ offers: z.array(offerSchema) })

const claimSchema = z.object({
  id: z.number().int().positive(),
  label: z.string(),
  description: z.string(),
  code: z.string().min(1),
  created_at: z.number(),
  order_ref: z.string(),
})

const selfResponseSchema = z.object({ items: z.array(claimSchema) })
const summaryResponseSchema = z.object({ has_claims: z.boolean() })

export type PurchaseGiftOffer = z.infer<typeof offerSchema>
export type PurchaseGiftClaim = z.infer<typeof claimSchema>

export const purchaseGiftOffersQueryKey = ['purchase-gifts', 'public'] as const

export function purchaseGiftClaimsQueryKey(userId: number, sid?: string) {
  return ['purchase-gifts', 'self', userId, sid] as const
}

export async function getPurchaseGiftOffers(): Promise<PurchaseGiftOffer[]> {
  const response = await api.get('/api/purchase-gifts/public')
  const result = requireServerSuccess(response.data)
  return publicResponseSchema.parse(result.data).offers
}

export async function getPurchaseGiftClaims(
  signal: AbortSignal
): Promise<PurchaseGiftClaim[]> {
  const response = await api.get('/api/purchase-gifts/self', {
    disableDuplicate: true,
    signal,
  })
  const result = requireServerSuccess(response.data)
  return selfResponseSchema.parse(result.data).items
}

export async function getPurchaseGiftSummary(
  signal: AbortSignal
): Promise<boolean> {
  const response = await api.get('/api/purchase-gifts/self?summary=1', {
    signal,
    disableDuplicate: true,
  })
  return summaryResponseSchema.parse(requireServerSuccess(response.data).data)
    .has_claims
}

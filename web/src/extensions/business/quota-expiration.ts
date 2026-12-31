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
import { z } from 'zod'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export const QUOTA_EXPIRATION_MAX_DAYS = 36_500
export const QUOTA_EXPIRATION_MAX_OVERRIDES = 500
const daysError = 'Enter a whole number from 0 to 36,500.'
const days = z.number().int().min(0).max(QUOTA_EXPIRATION_MAX_DAYS)
const userRule = z.object({
  next_expiry: z.number().int().positive().optional(),
  user_id: z.number().int().positive(),
  username: z.string(),
  days,
})

const policy = z.object({
  default_days: days,
  overrides: z
    .array(userRule)
    .nullish()
    .transform((value) => value ?? []),
})
export type QuotaExpirationPolicy = z.output<typeof policy>

const draftDays = z
  .string()
  .refine(
    (value) => /^\d+$/.test(value) && days.safeParse(Number(value)).success,
    daysError
  )
export const quotaExpirationForm = z.object({
  default_days: draftDays,
  overrides: z.array(userRule.extend({ days: draftDays })),
})
export type QuotaExpirationFormValues = z.infer<typeof quotaExpirationForm>

const endpoint = '/api/user/quota-expiration'
export const quotaExpirationQueryKey = ['business', 'quota-expiration'] as const

export async function getQuotaExpirationPolicy(): Promise<QuotaExpirationPolicy> {
  const res = await api.get<{ success: boolean; data?: unknown }>(endpoint)
  return policy.parse(requireServerSuccess(res.data).data)
}

export async function saveQuotaExpirationPolicy(
  value: QuotaExpirationFormValues
): Promise<QuotaExpirationPolicy> {
  const res = await api.put<{ success: boolean; data?: unknown }>(endpoint, {
    default_days: Number(value.default_days),
    overrides: value.overrides.map(({ user_id, days }) => ({
      user_id,
      days: Number(days),
    })),
  })
  return policy.parse(requireServerSuccess(res.data).data)
}

const backfillSummary = z.object({
  users: z.number().int().nonnegative(),
  orders: z.number().int().nonnegative(),
  quota_assigned: z.number().int().nonnegative(),
  quota_expired: z.number().int().nonnegative(),
})

export async function backfillQuotaExpiration(value: {
  user_id: number
  days: number
}) {
  const response = await api.post<{ success: boolean; data?: unknown }>(
    `${endpoint}/backfill`,
    value
  )
  return backfillSummary.parse(requireServerSuccess(response.data).data)
}

const balanceSnapshot = z.object({
  balance: z.number().int(),
  revision: z.number().int().nonnegative(),
})
export type BalanceSnapshot = z.infer<typeof balanceSnapshot>

export async function setBalanceExpiry(value: {
  user_id: number
  amount: number
  expires_at: number
  expected: BalanceSnapshot
}) {
  const res = await api.put<{ success: boolean; data?: boolean }>(
    `${endpoint}/balance`,
    value
  )
  requireServerSuccess(res.data)
}

const expiryPage = z.object({
  snapshot: balanceSnapshot,
  now: z.number().int(),
  has_more: z.boolean(),
  items: z.array(
    z.object({
      id: z.number().int().positive(),
      manual: z.boolean().optional(),
      trade_no: z.string(),
      complete_time: z.number().int(),
      quota_expires_at: z.number().int().positive(),
      quota_remaining: z.number().int().positive(),
    })
  ),
})
export type ExpiryCursor = { id: number; quota_expires_at: number }

export async function getQuotaExpirySchedule(
  userID: number,
  after: ExpiryCursor | null
) {
  const params = new URLSearchParams({ user_id: String(userID) })
  if (after) {
    params.set('after_time', String(after.quota_expires_at))
    params.set('after_id', String(after.id))
  }
  const res = await api.get<{ success: boolean; data?: unknown }>(
    `${endpoint}?${params}`
  )
  return expiryPage.parse(requireServerSuccess(res.data).data)
}

export type ExpiryEntry = z.infer<typeof expiryPage>['items'][number]

export async function cancelWalletExpiry(value: {
  user_id: number
  id: number
  quota_remaining: number
  quota_expires_at: number
}) {
  const res = await api.post<{ success: boolean; data?: boolean }>(
    `${endpoint}/cancel`,
    value
  )
  requireServerSuccess(res.data)
}

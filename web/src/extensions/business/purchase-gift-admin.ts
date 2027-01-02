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

const campaign = z.object({
  id: z.number().int(),
  enabled: z.boolean(),
  kind: z.enum(['topup', 'subscription']),
  trigger: z.string().default(''),
  target_quota: z.number(),
  target_amount_cents: z.number().default(0),
  plan_id: z.number(),
  label: z.string(),
  description: z.string(),
  plugin_id: z.string().default('purchase-gifts'),
  required_level: z.number().default(0),
  first_top_up_only: z.boolean().default(false),
  bonus_quota: z.number().default(0),
  starts: z.number().default(0),
  ends: z.number().default(0),
})

export type PurchaseGiftCampaign = z.infer<typeof campaign>

const adminData = z.object({
  campaigns: z.array(
    z.object({
      campaign,
      available_codes: z.number(),
      claimed_codes: z.number(),
      sold_out_orders: z.number(),
    })
  ),
})

type Response = { success: boolean; data?: unknown }
const endpoint = '/api/purchase-gifts/admin'

export const purchaseGiftQueryKey = ['business', 'purchase-gifts'] as const

export async function getPurchaseGiftCampaigns(pluginId = 'purchase-gifts') {
  const { data } = await api.get<Response>(endpoint, {
    params: { plugin_id: pluginId },
  })
  return adminData.parse(requireServerSuccess(data).data).campaigns
}

export async function savePurchaseGiftCampaign(value: PurchaseGiftCampaign) {
  const { data } = await api.put<Response>(endpoint, value)
  return campaign.parse(requireServerSuccess(data).data)
}

export async function importPurchaseGiftCodes(id: number, codes: string[]) {
  try {
    const { data } = await api.post<Response>(`${endpoint}/${id}/codes`, {
      codes,
    })
    return z
      .object({ added: z.number() })
      .parse(requireServerSuccess(data).data)
  } catch {
    // A client error object can retain the submitted code inventory.
    throw new Error()
  }
}

export async function clearPurchaseGiftCodes(id: number) {
  const { data } = await api.delete<Response>(`${endpoint}/${id}/codes`)
  return z
    .object({ deleted: z.number() })
    .parse(requireServerSuccess(data).data)
}

function fitsUTF8(value: string, max: number) {
  return new TextEncoder().encode(value).length <= max
}

const positiveIntegerInput = z
  .string()
  .regex(/^\d+$/)
  .refine((value) => Number(value) > 0 && Number.isSafeInteger(Number(value)))

const positiveMoneyInput = z
  .string()
  .regex(/^\d+(?:\.\d{1,2})?$/)
  .refine((value) => {
    const cents = Math.round(Number(value) * 100)
    return (
      Number(value) > 0 &&
      Number.isSafeInteger(cents) &&
      cents <= 100_000_000_000
    )
  })

export const purchaseGiftCampaignForm = z
  .object({
    label: z
      .string()
      .trim()
      .refine((value) => value !== '' && fitsUTF8(value, 120), {
        message: 'Enter a short label.',
      }),
    description: z
      .string()
      .trim()
      .refine((value) => fitsUTF8(value, 2000), {
        message: 'Shorten the description.',
      }),
    enabled: z.boolean(),
    kind: campaign.shape.kind,
    trigger: z.enum(['credited_quota', 'payment_amount']),
    target_quota: z.string(),
    target_amount: z.string(),
    plan_id: z.string(),
    codes: z.string().refine((value) => {
      if (value.trim() === '') return true
      const codes = parsePurchaseGiftCodeInput(value)
      return (
        codes.length > 0 &&
        codes.length <= 5000 &&
        codes.every((code) => fitsUTF8(code, 512) && !/\p{Cc}/u.test(code))
      )
    }, 'Enter up to 5,000 valid codes, one per line.'),
    required_level: z.string(),
    first_top_up_only: z.boolean(),
    bonus_quota: z.string(),
    starts: z.string(),
    ends: z.string(),
  })
  .superRefine((value, ctx) => {
    if (
      !/^\d+$/.test(value.required_level) ||
      Number(value.required_level) > 30
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['required_level'],
        message: 'Enter a valid level.',
      })
    }
    if (!/^\d+$/.test(value.bonus_quota)) {
      ctx.addIssue({
        code: 'custom',
        path: ['bonus_quota'],
        message: 'Enter a non-negative whole number.',
      })
    }
    if (
      value.kind === 'topup' &&
      value.trigger === 'credited_quota' &&
      !positiveIntegerInput.safeParse(value.target_quota).success
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['target_quota'],
        message: 'Enter a positive whole number of quota units.',
      })
    }
    if (
      value.kind === 'topup' &&
      value.trigger === 'payment_amount' &&
      !positiveMoneyInput.safeParse(value.target_amount).success
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['target_amount'],
        message: 'Enter a positive amount with up to two decimal places.',
      })
    }
    if (
      value.kind === 'subscription' &&
      !positiveIntegerInput.safeParse(value.plan_id).success
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['plan_id'],
        message: 'Select a subscription plan.',
      })
    }
  })

export type PurchaseGiftCampaignForm = z.infer<typeof purchaseGiftCampaignForm>

export function parsePurchaseGiftCodeInput(value: string) {
  return [
    ...new Set(
      value
        .split(/\r?\n/)
        .map((code) => code.trim())
        .filter(Boolean)
    ),
  ]
}

export const purchaseGiftCodeForm = z.object({
  codes: z.string().refine((value) => {
    const codes = parsePurchaseGiftCodeInput(value)
    return (
      codes.length > 0 &&
      codes.length <= 5000 &&
      codes.every((code) => fitsUTF8(code, 512) && !/\p{Cc}/u.test(code))
    )
  }, 'Enter up to 5,000 valid codes, one per line.'),
})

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
import { t } from 'i18next'
import { z } from 'zod'

import { getCurrencyDisplay } from '@/lib/currency'
import dayjs from '@/lib/dayjs'
import { parseTimestampFromInput } from '@/lib/format'

import type { Campaign } from '../types'

export const maxDrawAdjustments = 100
const maxQuota = 2147483647
// Leave room for plain-decimal defaults even at extreme finite wallet ratios.
const maxDecimalDigits = 768

// Only the numeric wallet settings can have an exponent. User input is
// length-bounded and checked for plain decimal syntax before conversion.
function decimalFraction(value: string) {
  const [mantissa, exponent = '0'] = value.split('e')
  const [whole, fraction = ''] = mantissa.split('.')
  const scale = fraction.length - Number(exponent)
  return {
    numerator: BigInt(whole + fraction) * 10n ** BigInt(Math.max(0, -scale)),
    denominator: 10n ** BigInt(Math.max(0, scale)),
  }
}

function walletUnit() {
  const { config, meta } = getCurrencyDisplay()
  if (meta.kind === 'tokens') {
    return { numerator: 1n, denominator: 1n, tokens: true }
  }
  if (
    !Number.isFinite(meta.exchangeRate) ||
    !Number.isFinite(config.quotaPerUnit)
  ) {
    return null
  }
  const rate = decimalFraction(String(meta.exchangeRate))
  const quota = decimalFraction(String(config.quotaPerUnit))
  if (quota.numerator <= 0n || rate.numerator <= 0n) {
    return null
  }
  return {
    numerator: rate.numerator * quota.denominator,
    denominator: rate.denominator * quota.numerator,
    tokens: false,
  }
}

// For repeating ratios round defaults in the opposite direction to saving:
// just below the threshold or just above the cap, within a fraction of a unit.
export function walletAmountInput(units = 0, roundUp = false): string {
  if (!units) return ''
  const unit = walletUnit()
  if (!unit || !Number.isSafeInteger(units)) return '-'
  const places = Math.max(12, unit.denominator.toString().length + 2)
  const scaled = BigInt(units) * unit.numerator * 10n ** BigInt(places)
  const rounded =
    (scaled + (roundUp ? unit.denominator - 1n : 0n)) / unit.denominator
  const digits = rounded.toString().padStart(places + 1, '0')
  return `${digits.slice(0, -places)}.${digits.slice(-places)}`.replace(
    /\.?0+$/,
    ''
  )
}

export type WalletAmountFieldName =
  | 'threshold'
  | 'rebateCap'
  | 'fixed'
  | 'drawThreshold'
  | 'freeThreshold'
export function walletAmountUnits(
  field: WalletAmountFieldName,
  value: string
): number {
  const optional = field !== 'fixed' && field !== 'threshold'
  if (!value && optional) return 0
  if (value.length > maxDecimalDigits || !/^(?:\d+\.?\d*|\.\d+)$/.test(value)) {
    return Number.NaN
  }
  const amount = decimalFraction(value)
  if (amount.numerator === 0n) return optional ? 0 : Number.NaN
  const unit = walletUnit()
  if (!unit) return Number.NaN
  const numerator = amount.numerator * unit.denominator
  const denominator = amount.denominator * unit.numerator
  const remainder = numerator % denominator
  if (unit.tokens && remainder !== 0n) return Number.NaN
  let units = numerator / denominator
  if (field !== 'fixed' && field !== 'rebateCap' && remainder > 0n) units++
  if (field === 'fixed' && remainder * 2n >= denominator) units++
  return units >= 1n && units <= BigInt(maxQuota) ? Number(units) : Number.NaN
}

function integer(value: string, min = 1, max = maxQuota): boolean {
  return /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max
}

const localTimeFormat = 'YYYY-MM-DDTHH:mm:ss'
function campaignTimestamp(value: string, original?: number): number {
  // A repeated local hour can represent two instants. Browsers may omit :00.
  if (original !== undefined) {
    const local = dayjs.unix(original).format(localTimeFormat)
    if (value === local || `${value}:00` === local) return original
  }
  return parseTimestampFromInput(value)
}

export function isValidPercent(value: string): boolean {
  return (
    /^\d+(\.\d{1,2})?$/.test(value) && Number(value) > 0 && Number(value) <= 100
  )
}
export function adjustedWinRate(total: number, delta: string): number | null {
  if (!isValidPercent(delta.replace(/^[+-]/, ''))) return null
  const rate = total + basisPoints(delta)
  return rate >= 0 && rate <= 10000 ? rate : null
}
export const campaignSchema = z
  .object({
    title: z.string().trim(),
    kind: z.enum(['draw', 'rebate', 'gift']),
    enabled: z.boolean(),
    start: z.string(),
    end: z.string(),
    originalTimes: z
      .object({ start_at: z.number(), end_at: z.number() })
      .optional(),
    allow: z.string(),
    deny: z.string(),
    cost: z.string(),
    limit: z.string(),
    drawThreshold: z.string(),
    freeThreshold: z.string(),
    freeLimit: z.string(),
    adjustments: z.array(z.object({ userId: z.string(), delta: z.string() })),
    prizes: z.array(
      z.object({
        name: z.string().trim(),
        quota: z.string(),
        percent: z.string(),
      })
    ),
    threshold: z.string(),
    rebateCap: z.string(),
    spendGroups: z.array(z.string().trim()),
    mode: z.enum(['fixed', 'rate']),
    fixed: z.string(),
    rate: z.string(),
  })
  .superRefine((data, ctx) => {
    function error(path: (string | number)[], message: string) {
      ctx.addIssue({ code: 'custom', message, path })
    }
    const amountError = t('Enter a whole number from 1 to 2147483647')
    const percentError = t('Enter 0.01 to 100 with up to two decimal places')
    if (!data.title || [...data.title].length > 80) {
      error(['title'], t('Enter 1–80 characters'))
    }
    const start = campaignTimestamp(data.start, data.originalTimes?.start_at)
    const end = campaignTimestamp(data.end, data.originalTimes?.end_at)
    if (!(start > 0)) error(['start'], t('Select date'))
    if (!(end > start)) {
      error(['end'], t('End time must be after start time'))
    }
    for (const key of ['allow', 'deny'] as const) {
      const value = data[key].trim()
      if (!value) {
        if (key === 'allow' && data.kind === 'gift') {
          error([key], t('Specify at least one gift recipient'))
        }
        continue
      }
      const list = value.split(/[,，\s]+/)
      if (
        list.length > 1000 ||
        list.some((id) => !integer(id, 1, Number.MAX_SAFE_INTEGER))
      ) {
        error([key], t('Enter up to 1000 positive user IDs'))
      }
    }
    const entry = walletAmountUnits('drawThreshold', data.drawThreshold)
    const free = walletAmountUnits('freeThreshold', data.freeThreshold)
    if (
      data.kind === 'rebate' ||
      (data.kind === 'draw' && (entry > 0 || free > 0))
    ) {
      const groups = data.spendGroups
      if (
        groups.length > 100 ||
        new Set(groups).size !== groups.length ||
        groups.some(
          (name) => !name || name.includes('\0') || [...name].length > 64
        )
      ) {
        error(
          ['spendGroups'],
          t('Select up to 100 unique groups with names of 1–64 characters')
        )
      }
    }
    if (data.kind === 'draw') {
      for (const [key, units] of [
        ['drawThreshold', entry],
        ['freeThreshold', free],
      ] as const) {
        if (!Number.isFinite(units)) {
          error(
            [key],
            t('Enter a valid wallet amount. Check the amount and precision.')
          )
        }
      }
      if (free > 0) {
        if (Number(data.cost) === 0) {
          error(
            ['freeThreshold'],
            t('Set a positive cost per draw to offer free draws based on spend')
          )
        } else if (free < entry) {
          error(
            ['freeThreshold'],
            t(
              'The free draw threshold cannot be lower than the entry threshold'
            )
          )
        }
        if (data.freeLimit && !integer(data.freeLimit, 0, Number(data.limit))) {
          error(
            ['freeLimit'],
            t('Enter a whole number from 0 to the draw limit per user')
          )
        }
      }
      if (!integer(data.cost, 0)) {
        error(['cost'], t('Enter a whole number from 0 to 2147483647'))
      }
      if (!integer(data.limit, 1, 1000)) {
        error(['limit'], t('Enter a whole number from 1 to 1000'))
      }
      if (!data.prizes.length || data.prizes.length > 20) {
        error(['prizes'], t('Add 1–20 prizes'))
      }
      let total = 0
      data.prizes.forEach((p, i) => {
        if (!p.name || [...p.name].length > 40) {
          error(['prizes', i, 'name'], t('Enter 1–40 characters'))
        }
        if (!integer(p.quota)) error(['prizes', i, 'quota'], amountError)
        if (!isValidPercent(p.percent)) {
          error(['prizes', i, 'percent'], percentError)
        } else {
          total += basisPoints(p.percent)
        }
      })
      if (total > 10000) {
        error(
          ['prizes', data.prizes.length - 1, 'percent'],
          t('Total probability cannot exceed 100%')
        )
      }
      const users = new Set<number>()
      data.adjustments.forEach((row, i) => {
        const id = Number(row.userId)
        const path = ['adjustments', i, 'userId']
        if (i >= maxDrawAdjustments) {
          error(path, t('Add up to 100 adjustments'))
        } else if (!integer(row.userId, 1, Number.MAX_SAFE_INTEGER)) {
          error(path, t('Invalid user ID'))
        } else if (users.has(id)) {
          error(path, t('Duplicate user ID'))
        }
        users.add(id)
        const rate = adjustedWinRate(total, row.delta)
        if (rate === 0 && (Number(data.cost) > 0 || entry > 0 || free > 0)) {
          error(
            ['adjustments', i, 'delta'],
            t(
              'A 0% win rate is only allowed for free draws with no spend requirement.'
            )
          )
        } else if (rate === null) {
          error(
            ['adjustments', i, 'delta'],
            t(
              'Enter a nonzero change with up to two decimals. Keep the win rate between 0% and 100%.'
            )
          )
        }
      })
      return
    }
    if (data.kind === 'rebate') {
      for (const field of ['threshold', 'rebateCap', 'fixed'] as const) {
        if (field === 'fixed' && data.mode === 'rate') continue
        if (!Number.isFinite(walletAmountUnits(field, data[field]))) {
          error(
            [field],
            t('Enter a valid wallet amount. Check the amount and precision.')
          )
        }
      }
      if (data.mode === 'rate' && !isValidPercent(data.rate)) {
        error(['rate'], percentError)
      }
      return
    }
    if (!integer(data.fixed)) error(['fixed'], amountError)
  })
export type CampaignForm = z.infer<typeof campaignSchema>
export const emptyPrize = { name: '', quota: '', percent: '' }
export function campaignDefaults(c?: Campaign): CampaignForm {
  const start = c ? dayjs.unix(c.start_at) : dayjs().startOf('minute')
  const end = c ? dayjs.unix(c.end_at) : start.add(7, 'day')
  return {
    title: c?.title ?? '',
    enabled: c?.enabled ?? true,
    kind: c?.kind ?? 'draw',
    start: start.format(localTimeFormat),
    end: end.format(localTimeFormat),
    originalTimes: c && { start_at: c.start_at, end_at: c.end_at },
    allow: c?.allow_users?.join(', ') ?? '',
    deny: c?.deny_users?.join(', ') ?? '',
    cost: String(c?.cost ?? 0),
    limit: String(c?.draw_limit ?? 1),
    drawThreshold: walletAmountInput(c?.draw_threshold),
    freeThreshold: walletAmountInput(c?.free_threshold),
    freeLimit: String(c?.free_limit || ''),
    adjustments:
      c?.draw_adjustments?.map((row) => ({
        userId: String(row.user_id),
        delta: String(row.delta_bps / 100),
      })) ?? [],
    prizes: c?.prizes?.map((p) => ({
      name: p.name,
      quota: String(p.quota),
      percent: String((p.bps ?? 0) / 100),
    })) ?? [emptyPrize],
    threshold: walletAmountInput(c?.threshold),
    rebateCap: walletAmountInput(c?.rebate_cap, true),
    spendGroups: c?.spend_groups ?? [],
    mode: c?.rate_bps ? 'rate' : 'fixed',
    fixed:
      c?.kind === 'rebate'
        ? walletAmountInput(c.fixed)
        : String(c?.fixed || ''),
    rate: c?.rate_bps ? String(c.rate_bps / 100) : '',
  }
}
function ids(value: string): number[] {
  return value.trim()
    ? value
        .trim()
        .split(/[,，\s]+/)
        .map(Number)
    : []
}
export function basisPoints(percent: string): number {
  return Math.round(Number(percent) * 100)
}
export function toCampaign(data: CampaignForm, c?: Campaign): Campaign {
  const original = c ?? data.originalTimes
  const draw = data.kind === 'draw'
  const rebate = data.kind === 'rebate'
  const rate = rebate && data.mode === 'rate'
  const drawThreshold = draw
    ? walletAmountUnits('drawThreshold', data.drawThreshold)
    : 0
  const freeThreshold = draw
    ? walletAmountUnits('freeThreshold', data.freeThreshold)
    : 0
  const rebateCap = rebate ? walletAmountUnits('rebateCap', data.rebateCap) : 0
  let fixed = 0
  if (rebate && !rate) fixed = walletAmountUnits('fixed', data.fixed)
  if (data.kind === 'gift') fixed = Number(data.fixed)
  const tracksSpend = rebate || drawThreshold > 0 || freeThreshold > 0
  return {
    id: c?.id ?? 0,
    version: c?.version ?? 0,
    title: data.title,
    enabled: data.enabled,
    kind: data.kind,
    start_at: campaignTimestamp(data.start, original?.start_at),
    end_at: campaignTimestamp(data.end, original?.end_at),
    allow_users: ids(data.allow),
    deny_users: ids(data.deny),
    cost: draw ? Number(data.cost) : 0,
    draw_limit: draw ? Number(data.limit) : Number(data.kind === 'gift'),
    ...(draw &&
      data.adjustments.length > 0 && {
        draw_adjustments: data.adjustments.map((row) => ({
          user_id: Number(row.userId),
          delta_bps: basisPoints(row.delta),
        })),
      }),
    prizes: draw
      ? data.prizes.map((p) => ({
          name: p.name,
          quota: Number(p.quota),
          bps: basisPoints(p.percent),
        }))
      : [],
    threshold: rebate ? walletAmountUnits('threshold', data.threshold) : 0,
    ...(rebateCap > 0 && { rebate_cap: rebateCap }),
    ...(drawThreshold > 0 && { draw_threshold: drawThreshold }),
    ...(freeThreshold > 0 && { free_threshold: freeThreshold }),
    ...(freeThreshold > 0 &&
      Number(data.freeLimit) > 0 && { free_limit: Number(data.freeLimit) }),
    ...(tracksSpend &&
      data.spendGroups.length > 0 && { spend_groups: data.spendGroups }),
    fixed,
    rate_bps: rate ? basisPoints(data.rate) : 0,
  }
}

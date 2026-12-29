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
import { afterEach, expect, it } from 'vitest'

import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { campaignDefaults, campaignSchema, toCampaign } from '../lib/campaign'

afterEach(() =>
  useSystemConfigStore
    .getState()
    .setConfig({ currency: DEFAULT_CURRENCY_CONFIG })
)
function tokens() {
  useSystemConfigStore.getState().setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'TOKENS' },
  })
}
const form = {
  ...campaignDefaults(),
  title: 'Winter',
  start: '2027-01-01T10:00:05',
  end: '2027-01-02T01:00',
  allow: '1，2 3',
  deny: '2',
  cost: '2147483647',
  limit: '1000',
  prizes: [
    { name: 'Gold', quota: '30', percent: '0.01' },
    { name: 'Silver', quota: '5', percent: '99.99' },
  ],
}

it('converts local dates, positive IDs and two-decimal percentages to an integer campaign', () => {
  const data = campaignSchema.parse(form)
  expect(toCampaign(data)).toMatchObject({
    kind: 'draw',
    cost: 2147483647,
    draw_limit: 1000,
    start_at: new Date(2027, 0, 1, 10, 0, 5).getTime() / 1000,
    allow_users: [1, 2, 3],
    deny_users: [2],
    prizes: [{ bps: 1 }, { bps: 9999 }],
  })
})
it.each([
  { cost: '-1' },
  { cost: '1.5' },
  { cost: '2147483648' },
  { limit: '1001' },
  { limit: '0' },
  { end: form.start },
  { allow: '1,-2' },
  { allow: '0' },
  { allow: '9007199254740992' },
  { deny: '9007199254740993' },
  { deny: '2.1' },
  { title: 'a'.repeat(81) },
  { prizes: [] },
  { prizes: Array(21).fill(form.prizes[0]) },
])('rejects invalid draw fields: %s', (invalid) => {
  expect(campaignSchema.safeParse({ ...form, ...invalid }).success).toBe(false)
})
it.each([
  { percent: '100' },
  { percent: '0.001' },
  { percent: '0' },
  { quota: '0' },
  { quota: '2147483648' },
  { name: 'a'.repeat(41) },
])('rejects invalid prize rules: %s', (invalid) => {
  expect(
    campaignSchema.safeParse({
      ...form,
      prizes: [form.prizes[0], { ...form.prizes[1], ...invalid }],
    }).success
  ).toBe(false)
})
it('requires explicit gift recipients and drops any stale draw settings', () => {
  const gift = { ...form, kind: 'gift', fixed: '99' }
  expect(campaignSchema.safeParse({ ...gift, allow: '' }).success).toBe(false)
  expect(toCampaign(campaignSchema.parse(gift))).toMatchObject({
    cost: 0,
    draw_limit: 1,
    prizes: [],
    fixed: 99,
    threshold: 0,
    rate_bps: 0,
  })
})
it('uses either a fixed rebate or a rate, never both', () => {
  tokens()
  const rebate = {
    ...form,
    kind: 'rebate',
    threshold: '500',
    fixed: '100',
    rate: '12.34',
  }
  expect(
    toCampaign(campaignSchema.parse({ ...rebate, mode: 'rate' }))
  ).toMatchObject({ fixed: 0, rate_bps: 1234, threshold: 500 })
  expect(
    toCampaign(campaignSchema.parse({ ...rebate, mode: 'fixed' }))
  ).toMatchObject({ fixed: 100, rate_bps: 0 })
  expect(
    campaignSchema.safeParse({ ...rebate, mode: 'rate', rate: '0' }).success
  ).toBe(false)
})

const rebate = {
  ...form,
  kind: 'rebate',
  threshold: '1',
  fixed: '50',
  rate: '5',
}
it('keeps the second occurrence of both fall-back times when pausing with omitted zero seconds', () => {
  const campaign = {
    ...toCampaign(campaignSchema.parse(rebate)),
    start_at: 1793513700,
    end_at: 1793514600,
  }
  const defaults = campaignDefaults(campaign)
  const data = campaignSchema.parse({
    ...defaults,
    enabled: false,
    start: defaults.start.slice(0, -3),
    end: defaults.end.slice(0, -3),
  })
  expect(toCampaign(data, campaign)).toEqual({ ...campaign, enabled: false })
})

it('validates and saves a changed end time against the original start instant', () => {
  const campaign = {
    ...toCampaign(campaignSchema.parse(rebate)),
    start_at: 1793513700,
    end_at: 1793514600,
  }
  const defaults = campaignDefaults(campaign)
  expect(
    campaignSchema.safeParse({ ...defaults, end: '2026-10-01T01:30' }).success
  ).toBe(false)
  const data = campaignSchema.parse({ ...defaults, end: '2026-11-02T01:30:05' })
  expect(toCampaign(data, campaign)).toEqual({
    ...campaign,
    end_at: new Date(2026, 10, 2, 1, 30, 5).getTime() / 1000,
  })
})

it.each(['fixed', 'rate'])(
  'round-trips a %s rebate with a cap and trimmed request groups',
  (mode) => {
    tokens()
    const spendGroups = [' vip ', '🚀'.repeat(64)]
    const data = campaignSchema.parse({
      ...rebate,
      mode,
      rebateCap: '2147483647',
      spendGroups,
    })
    const saved = toCampaign(data)
    expect(saved).toMatchObject({
      rebate_cap: 2147483647,
      spend_groups: ['vip', spendGroups[1]],
    })
    expect(toCampaign(campaignDefaults(saved), saved)).toEqual(saved)
  }
)
it.each([
  { rebateCap: '-1' },
  { rebateCap: '0.00000001' },
  { rebateCap: '2147483648' },
  { spendGroups: [' '] },
  { spendGroups: ['vip', ' vip'] },
  { spendGroups: ['vip\0'] },
  { spendGroups: ['🚀'.repeat(65)] },
  { spendGroups: Array.from({ length: 101 }, (_, i) => String(i)) },
])('rejects invalid rebate rules before saving: %s', (invalid) => {
  expect(campaignSchema.safeParse({ ...rebate, ...invalid }).success).toBe(
    false
  )
})
it.each(['', '0'])(
  'omits default cap %j and all-group scope for legacy rebates',
  (rebateCap) => {
    const saved = toCampaign(campaignSchema.parse({ ...rebate, rebateCap }))
    expect(saved).not.toHaveProperty('rebate_cap')
    expect(saved).not.toHaveProperty('spend_groups')
    expect(campaignDefaults(saved)).toMatchObject({
      rebateCap: '',
      spendGroups: [],
    })
  }
)

it('uses fractional wallet amounts and never treats a tiny positive cap as unlimited', () => {
  expect(
    toCampaign(
      campaignSchema.parse({
        ...rebate,
        threshold: '20.5',
        rebateCap: '1.5',
        fixed: '0.025',
      })
    )
  ).toMatchObject({ threshold: 10250000, rebate_cap: 750000, fixed: 12500 })
  for (const rebateCap of [
    '0.000001',
    '-0.001',
    '1e-4',
    'NaN',
    'Infinity',
    '4295',
  ]) {
    expect(campaignSchema.safeParse({ ...rebate, rebateCap }).success).toBe(
      false
    )
  }
  tokens()
  expect(
    campaignSchema.safeParse({ ...rebate, rebateCap: '1.5' }).success
  ).toBe(false)
})

it('rounds long decimal wallet inputs directionally without converting through Number first', () => {
  const preciseThreshold = campaignSchema.parse({
    ...rebate,
    threshold: '20.0000000000000001',
    rebateCap: '',
  })
  expect(toCampaign(preciseThreshold).threshold).toBe(10000001)
})

it.each(['0.00000199999999999999999', `1.${'0'.repeat(1000)}`])(
  'rejects a sub-unit or overlong cap instead of saving it (case %#)',
  (rebateCap) => {
    const result = campaignSchema.safeParse({ ...rebate, rebateCap })
    expect(result.error?.issues[0].path).toEqual(['rebateCap'])
  }
)

it('rejects even a tiny fractional token amount', () => {
  tokens()
  expect(
    campaignSchema.safeParse({ ...rebate, fixed: '1.00000000000000001' })
      .success
  ).toBe(false)
})

it.each([
  [3, 7],
  [500000, 0.0001],
  [500000, 1e-17],
  [500000, 1e-60],
])(
  'round-trips old rebate units with %i units per USD and exchange rate %s',
  (quotaPerUnit, customCurrencyExchangeRate) => {
    const old = {
      ...toCampaign(campaignSchema.parse(rebate)),
      threshold: 2,
      rebate_cap: 1,
      fixed: 2147483647,
    }
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CUSTOM',
        quotaPerUnit,
        customCurrencyExchangeRate,
      },
    })
    expect(
      toCampaign(campaignSchema.parse(campaignDefaults(old)), old)
    ).toEqual(old)
  }
)

it('keeps legacy raw amounts unchanged even below a cent in custom currencies', () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CUSTOM',
      customCurrencyExchangeRate: 0.05,
      customCurrencySymbol: 'pts',
    },
  })
  const old = {
    ...toCampaign(
      campaignSchema.parse({ ...rebate, fixed: '0.0003', threshold: '0.0001' })
    ),
    threshold: 1,
    rebate_cap: 2,
    fixed: 1,
  }
  expect(toCampaign(campaignSchema.parse(campaignDefaults(old)), old)).toEqual(
    old
  )
})

const draw = {
  ...form,
  prizes: [form.prizes[0], { ...form.prizes[1], percent: '20' }],
}
it.each([
  { cost: '5' },
  { cost: '0', drawThreshold: '10' },
  { cost: '5', freeThreshold: '20' },
])('rejects zero odds when payment or spend is required: %j', (rules) => {
  expect(
    campaignSchema.safeParse({
      ...draw,
      ...rules,
      adjustments: [{ userId: '1', delta: '-20.01' }],
    }).success
  ).toBe(false)
})
it('round-trips signed odds adjustments at both limits without changing prize weights', () => {
  const saved = toCampaign(
    campaignSchema.parse({
      ...draw,
      cost: '0',
      adjustments: [
        { userId: '1', delta: '+79.99' },
        { userId: '3', delta: '-20.01' },
      ],
    })
  )
  expect(saved).toMatchObject({
    prizes: [{ bps: 1 }, { bps: 2000 }],
    draw_adjustments: [
      { user_id: 1, delta_bps: 7999 },
      { user_id: 3, delta_bps: -2001 },
    ],
  })
  expect(
    toCampaign(campaignSchema.parse(campaignDefaults(saved)), saved)
  ).toEqual(saved)
})

it.each(['', '0', '-1', '1.2', '1e2', '9007199254740993'])(
  'rejects invalid adjustment user ID %j',
  (userId) => {
    const result = campaignSchema.safeParse({
      ...draw,
      adjustments: [{ userId, delta: '1' }],
    })
    expect(result.error?.issues[0].path).toEqual(['adjustments', 0, 'userId'])
  }
)
it('rejects a second adjustment for the same numeric user ID', () => {
  const result = campaignSchema.safeParse({
    ...draw,
    adjustments: [
      { userId: '1', delta: '1' },
      { userId: '01', delta: '-1' },
    ],
  })
  expect(result.error?.issues[0].path).toEqual(['adjustments', 1, 'userId'])
})
it('allows up to 100 unique adjustments and rejects the next one', () => {
  const adjustments = Array.from({ length: 100 }, (_, i) => ({
    userId: String(i + 1),
    delta: '0.01',
  }))
  expect(campaignSchema.safeParse({ ...draw, adjustments }).success).toBe(true)
  adjustments.push({ userId: '101', delta: '0.01' })
  expect(campaignSchema.safeParse({ ...draw, adjustments }).success).toBe(false)
})
it.each(['', '0', '-0.00', '0.001', '1e1', '-20.02', '+80'])(
  'rejects a malformed, zero or out-of-range adjustment %j',
  (delta) => {
    const result = campaignSchema.safeParse({
      ...draw,
      adjustments: [{ userId: '1', delta }],
    })
    expect(result.error?.issues[0].path).toEqual(['adjustments', 0, 'delta'])
  }
)
it.each(['gift', 'rebate'])(
  'ignores invalid draw adjustments after switching to %s',
  (kind) => {
    const data = campaignSchema.parse({
      ...rebate,
      kind,
      adjustments: [{ userId: '', delta: '' }],
    })
    expect(toCampaign(data)).not.toHaveProperty('draw_adjustments')
  }
)

const gated = {
  ...form,
  cost: '5',
  limit: '3',
  drawThreshold: '15',
  freeThreshold: '20',
  freeLimit: '2',
  spendGroups: ['a', 'b'],
}
it('uses wallet currency for both draw gates and rounds up without changing the price', () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CNY',
      usdExchangeRate: 7,
    },
  })
  const saved = toCampaign(
    campaignSchema.parse({
      ...gated,
      drawThreshold: '20',
      freeThreshold: '30.5',
    })
  )
  expect(saved).toMatchObject({
    cost: 5,
    draw_threshold: 1428572,
    free_threshold: 2178572,
    free_limit: 2,
  })
  const legacy = { ...saved, draw_threshold: 20, free_threshold: 30 }
  expect(
    toCampaign(campaignSchema.parse(campaignDefaults(legacy)), legacy)
  ).toEqual(legacy)
  expect(
    toCampaign(
      campaignSchema.parse({ ...form, cost: '0', drawThreshold: '20' })
    )
  ).toMatchObject({ cost: 0, draw_threshold: 1428572 })
  expect(
    campaignSchema.safeParse({ ...gated, freeThreshold: '1e' }).success
  ).toBe(false)
  expect(
    campaignSchema.safeParse({ ...gated, freeThreshold: '0.00001' }).success
  ).toBe(false)
})
it('round-trips both draw thresholds without adding attempts or leaking the rebate cap', () => {
  tokens()
  const saved = toCampaign(campaignSchema.parse({ ...gated, rebateCap: '5' }))
  expect(saved).toMatchObject({
    cost: 5,
    draw_limit: 3,
    draw_threshold: 15,
    free_threshold: 20,
    free_limit: 2,
    spend_groups: ['a', 'b'],
  })
  expect(saved).not.toHaveProperty('rebate_cap')
  expect(toCampaign(campaignDefaults(saved), saved)).toEqual(saved)
})
it.each([
  { drawThreshold: '2147483648' },
  { drawThreshold: '-1' },
  { freeThreshold: '1.5' },
  { freeThreshold: '2147483648' },
  { freeThreshold: '14' },
  { cost: '0' },
  { freeLimit: '4' },
  { freeLimit: '-1' },
  { freeLimit: '1.5' },
  { spendGroups: [' '] },
])('rejects inconsistent draw settings: %s', (invalid) => {
  expect(campaignSchema.safeParse({ ...gated, ...invalid }).success).toBe(false)
})
it.each(['', '0'])(
  'disables each optional draw rule independently with %j',
  (off) => {
    tokens()
    const paid = toCampaign(
      campaignSchema.parse({ ...gated, freeThreshold: off })
    )
    expect(paid).toMatchObject({ draw_threshold: 15, spend_groups: ['a', 'b'] })
    expect(paid).not.toHaveProperty('free_limit')
    expect(paid).not.toHaveProperty('free_threshold')
    const free = toCampaign(
      campaignSchema.parse({ ...gated, drawThreshold: off, freeLimit: off })
    )
    expect(free).toMatchObject({ free_threshold: 20, spend_groups: ['a', 'b'] })
    expect(free).not.toHaveProperty('free_limit')
    expect(free).not.toHaveProperty('draw_threshold')
  }
)
it.each(['draw', 'gift'])(
  'drops inactive spend rules when switching to an ordinary %s',
  (kind) => {
    const saved = toCampaign(
      campaignSchema.parse({
        ...gated,
        kind,
        drawThreshold: '',
        freeThreshold: '',
        rebateCap: '15',
        fixed: '10',
      })
    )
    for (const field of [
      'spend_groups',
      'rebate_cap',
      'free_limit',
      'draw_threshold',
      'free_threshold',
    ]) {
      expect(saved).not.toHaveProperty(field)
    }
  }
)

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
import { expect, it } from 'vitest'

import { campaignDefaults, campaignSchema, toCampaign } from '../lib/campaign'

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
it.each(['fixed', 'rate'])(
  'round-trips a %s rebate with a cap and trimmed request groups',
  (mode) => {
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
  { rebateCap: '1.5' },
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

const gated = {
  ...form,
  cost: '5',
  limit: '3',
  drawThreshold: '15',
  freeThreshold: '20',
  freeLimit: '2',
  spendGroups: ['a', 'b'],
}
it('round-trips both draw thresholds without adding attempts or leaking the rebate cap', () => {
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

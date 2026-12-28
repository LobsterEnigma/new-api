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

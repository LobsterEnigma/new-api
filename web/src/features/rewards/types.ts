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
export type Campaign = {
  id: number
  version: number
  title: string
  kind: 'draw' | 'gift' | 'rebate'
  enabled: boolean
  start_at: number
  end_at: number
  allow_users?: number[]
  deny_users?: number[]
  draw_adjustments?: { user_id: number; delta_bps: number }[]
  estimated_rebate?: number
  cost: number
  draw_limit: number
  draw_threshold?: number
  free_threshold?: number
  free_limit?: number
  prizes: { name: string; quota: number; bps?: number }[]
  threshold: number
  rebate_cap?: number
  spend_groups?: string[]
  fixed: number
  rate_bps: number
  used?: number
  free_used?: number
  effective_cost?: number
  spend?: number
  settled?: boolean
}
export type Entry = {
  id: number
  campaign_id: number
  title: string
  kind: Campaign['kind']
  prize: string
  cost: number
  reward: number
  created_at: number
  spend: number
}
export type Rewards = { campaigns: Campaign[]; history: Entry[] }

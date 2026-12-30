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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import type { Rewards, Campaign, Entry } from './types'

type Response<T> = { success: boolean; data: T }
export async function getWalletRebates(userId: number): Promise<Campaign[]> {
  if (!userId || useAuthStore.getState().auth.user?.id !== userId) return []
  const res = await api.get<Response<Pick<Rewards, 'campaigns'>>>(
    '/api/rewards/rebates',
    { disableDuplicate: true }
  )
  if (useAuthStore.getState().auth.user?.id !== userId) return []
  return requireServerSuccess(res.data).data.campaigns ?? []
}

export async function getRewards(scope: 'self' | 'admin'): Promise<Rewards> {
  // A mutation can invalidate this list while a pre-mutation poll is in flight.
  const res = await api.get<Response<Partial<Rewards>>>(
    `/api/rewards/${scope}`,
    { disableDuplicate: true }
  )
  const data = requireServerSuccess(res.data).data
  const campaigns = data.campaigns ?? []
  // Keep private history out of the admin cache and targeting/odds out of self.
  if (scope === 'admin') return { campaigns, history: [] }
  return {
    campaigns: campaigns.map(
      ({
        allow_users: _allow,
        deny_users: _deny,
        draw_adjustments: _adjustments,
        prizes,
        ...campaign
      }) => ({
        ...campaign,
        prizes: (prizes ?? []).map(({ name, quota }) => ({ name, quota })),
      })
    ),
    history: data.history ?? [],
  }
}

export async function claim(
  campaign: Campaign,
  requestId: string,
  expectedCost: number
): Promise<Entry> {
  const res = await api.post<Response<Entry>>(
    `/api/rewards/${campaign.id}/draw`,
    {
      version: campaign.version,
      request_id: requestId,
      expected_cost: expectedCost,
    }
  )
  return requireServerSuccess(res.data).data
}

export async function deleteCampaign({ id, version }: Campaign): Promise<void> {
  const res = await api.delete<Response<null>>(`/api/rewards/admin/${id}`, {
    data: { version },
  })
  requireServerSuccess(res.data)
}

export async function saveCampaign(campaign: Campaign): Promise<Campaign> {
  const res = campaign.id
    ? await api.put<Response<Campaign>>(
        `/api/rewards/admin/${campaign.id}`,
        campaign
      )
    : await api.post<Response<Campaign>>('/api/rewards/admin', campaign)
  return requireServerSuccess(res.data).data
}

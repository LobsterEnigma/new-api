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
import { useQuery } from '@tanstack/react-query'
import { Gift } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { useIsAdmin } from '@/hooks/use-admin'
import { useAuthStore } from '@/stores/auth-store'

import { getRewards } from './api'
import { CampaignCard } from './components/CampaignCard'
import { ManageCampaigns } from './components/ManageCampaigns'
import { RewardHistory } from './components/RewardHistory'
import type { Campaign } from './types'

type Props = { kinds?: Campaign['kind'][]; onRefresh: () => void }
export function RewardsCenter(props: Props) {
  const { t } = useTranslation()
  const admin = useIsAdmin()
  const userId = useAuthStore((s) => s.auth.user?.id)
  return (
    <Dialog
      title={t('Rewards center')}
      trigger={
        <Button variant='outline'>
          <Gift aria-hidden='true' />
          {t('Rewards center')}
        </Button>
      }
      contentClassName='sm:max-w-3xl'
    >
      <Tabs
        key={`${userId}-${admin}`}
        defaultValue='campaigns'
        className='gap-4'
      >
        <TabsList className='w-full' aria-label={t('Rewards center')}>
          <TabsTrigger value='campaigns'>{t('Campaigns')}</TabsTrigger>
          <TabsTrigger value='history'>{t('History')}</TabsTrigger>
          {admin && <TabsTrigger value='admin'>{t('Manage')}</TabsTrigger>}
        </TabsList>
        <TabsContent value='campaigns'>
          <RewardsPanel {...props} view='campaigns' />
        </TabsContent>
        <TabsContent value='history'>
          <RewardsPanel {...props} view='history' />
        </TabsContent>
        {admin && (
          <TabsContent value='admin'>
            <RewardsPanel {...props} view='admin' />
          </TabsContent>
        )}
      </Tabs>
    </Dialog>
  )
}
function RewardsPanel(
  props: Props & { view: 'campaigns' | 'history' | 'admin' }
) {
  const { t } = useTranslation()
  const userId = useAuthStore((s) => s.auth.user?.id)
  const scope = props.view === 'admin' ? 'admin' : 'self'
  const query = useQuery({
    queryKey: ['rewards', userId, scope, props.kinds],
    queryFn: () => getRewards(scope),
    refetchInterval: 30000,
  })
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    if (props.view === 'history') return
    // Only rerender at the next campaign boundary, not every second.
    const transitions =
      query.data?.campaigns.flatMap((c) => [c.start_at, c.end_at]) ?? []
    const next = transitions.reduce(
      (time, at) => (at > now ? Math.min(time, at) : time),
      Infinity
    )
    if (!Number.isFinite(next)) return
    const delay = Math.min(2147483647, Math.max(0, next * 1000 - Date.now()))
    const timer = setTimeout(() => setNow(Date.now() / 1000), delay)
    return () => clearTimeout(timer)
  }, [now, props.view, query.data])
  if (query.isPending) return <LoadingState />
  const failure = query.isError ? (
    <ErrorState
      onRetry={() => void query.refetch()}
      description={query.error.message}
      className='min-h-32'
    />
  ) : null
  if (!query.data) return failure
  if (props.view === 'admin') {
    return (
      <>
        {failure}
        <ManageCampaigns
          kinds={props.kinds}
          campaigns={query.data.campaigns}
          now={now}
          onRefresh={props.onRefresh}
        />
      </>
    )
  }
  if (failure) return failure
  if (props.view === 'history') {
    return <RewardHistory entries={query.data.history} />
  }
  const campaigns = query.data.campaigns.filter((c) => c.enabled)
  if (!campaigns.length) {
    return <EmptyState icon={Gift} title={t('No campaigns available')} />
  }
  return (
    <div className='grid gap-4 sm:grid-cols-2'>
      {campaigns.map((c) => (
        <CampaignCard
          key={`${c.id}-${c.version}`}
          campaign={c}
          now={now}
          onRefresh={props.onRefresh}
        />
      ))}
    </div>
  )
}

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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { activePlugins } from '@/extensions/business/registry'
import {
  GroupSalesContext,
  saleDelay,
  type GroupSale,
} from '@/extensions/business/sales'
import { useStatus } from '@/hooks/use-status'
import { getUserGroups } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import { ApiKeysDialogs } from './components/api-keys-dialogs'
import { ApiKeysPrimaryButtons } from './components/api-keys-primary-buttons'
import { ApiKeysProvider } from './components/api-keys-provider'
import { ApiKeysTable } from './components/api-keys-table'

function ApiKeysPage(props: { premium: boolean }) {
  const { t } = useTranslation()
  const { data } = useQuery({
    queryKey: ['user-groups'],
    queryFn: async () => requireServerSuccess(await getUserGroups()),
    refetchOnMount: 'always',
    refetchInterval: (query) => {
      const delay = Object.values(query.state.data?.data ?? {}).reduce(
        (next, g) => Math.min(next, saleDelay(g.sale, g.sale?.server_time)),
        Infinity
      )
      return Number.isFinite(delay)
        ? Math.max(1000, delay - (Date.now() - query.state.dataUpdatedAt))
        : false
    },
  })
  const sales = useMemo(() => {
    const active = new Map<string, GroupSale>()
    for (const [name, { sale }] of Object.entries(data?.data ?? {})) {
      if (
        sale &&
        sale.starts <= sale.server_time &&
        sale.server_time < sale.ends
      ) {
        active.set(name, sale)
      }
    }
    return active
  }, [data])
  return (
    <ApiKeysProvider>
      <SectionPageLayout fixedContent>
        <SectionPageLayout.Title>{t('API Keys')}</SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <ApiKeysPrimaryButtons />
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <ApiKeysTable premium={props.premium} />
        </SectionPageLayout.Content>
      </SectionPageLayout>
      <GroupSalesContext.Provider value={sales}>
        <ApiKeysDialogs />
      </GroupSalesContext.Provider>
    </ApiKeysProvider>
  )
}

export function ApiKeys() {
  const { status } = useStatus()
  return (
    <ApiKeysPage
      premium={activePlugins(status?.business_plugins).includes('api-keys-ui')}
    />
  )
}

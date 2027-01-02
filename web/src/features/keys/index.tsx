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
  const shell = props.premium
    ? 'relative overflow-hidden rounded-[2rem] border border-sky-500/15 bg-[radial-gradient(circle_at_12%_0%,rgba(56,189,248,0.16),transparent_32%),linear-gradient(135deg,rgba(15,23,42,0.98),rgba(30,41,59,0.94))] p-3 shadow-[0_24px_80px_-38px_rgba(14,165,233,0.65)] sm:p-5'
    : ''
  return (
    <ApiKeysProvider>
      <SectionPageLayout fixedContent>
        <SectionPageLayout.Title>{t('API Keys')}</SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <ApiKeysPrimaryButtons />
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <div className={shell + (props.premium ? ' group' : '')}>
            {props.premium && (
              <>
                <div
                  aria-hidden='true'
                  className='pointer-events-none absolute -top-28 -right-24 size-72 rounded-full bg-sky-300/10 blur-3xl transition-transform duration-700 group-hover:-translate-x-5 group-hover:translate-y-4'
                />
                <div
                  aria-hidden='true'
                  className='pointer-events-none absolute -bottom-28 -left-24 size-72 rounded-full bg-indigo-300/10 blur-3xl transition-transform duration-700 group-hover:translate-x-5 group-hover:-translate-y-4'
                />
              </>
            )}
            <div
              className={
                props.premium
                  ? 'relative rounded-[1.5rem] border border-white/35 bg-white/55 p-1 shadow-[0_18px_60px_-36px_rgba(15,23,42,0.45)] backdrop-blur-2xl sm:p-2 dark:border-white/10 dark:bg-slate-950/45'
                  : ''
              }
            >
              <ApiKeysTable />
            </div>
          </div>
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

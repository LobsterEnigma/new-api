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
import { useQuery, useInfiniteQuery, useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from '@/components/ui/table'
import { useDebounce } from '@/hooks/use-debounce'
import { useStatus } from '@/hooks/use-status'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { formatNumber, formatTimestamp } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { activePlugins } from './registry'

type ReviewKind = 'sharing-review' | 'conversation-review'
type Row = {
  user_id: number
  username: string
  key_id: number
  at: number
  id?: string
  cursor?: string
  model?: string
  calls?: number
  networks?: number
  switches?: number
  flagged?: boolean
}
type Content = { question?: string; reply?: string }

function useReview<T>(path: string) {
  const viewer = useAuthStore((s) => s.auth.user?.id)
  return useQuery({
    queryKey: ['admin-review', viewer, path],
    queryFn: async ({ signal }) =>
      requireServerSuccess(
        (
          await api.get<{ success: boolean; data: T }>(`/api/log/${path}`, {
            signal,
          })
        ).data
      ).data,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
}

function Conversation({ row, onDeleted }: { row: Row; onDeleted: () => void }) {
  const { t } = useTranslation()
  const [confirm, setConfirm] = useState(false)
  const remove = useMutation({
    mutationFn: async () =>
      requireServerSuccess(
        (await api.delete(`/api/log/conversation-review/${row.id}`)).data
      ),
    onSuccess: onDeleted,
    onError: (error) => handleServerError(error),
  })
  const query = useReview<Content>(`conversation-review/${row.id}`)
  if (query.isPending) return <LoadingState />
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />
  return (
    <div className='space-y-3'>
      <p className='text-muted-foreground text-xs'>
        {row.username} #{row.user_id} · {row.model} · {formatTimestamp(row.at)}
      </p>
      {[
        [
          t('User question'),
          query.data.question ||
            t('No user text was recorded for this request.'),
        ],
        [
          t('AI reply'),
          query.data.reply ||
            t('No visible reply was recorded for this request.'),
        ],
      ].map(([label, text]) => (
        <section key={label} className='rounded-xl border p-4'>
          <h3 className='mb-2 text-sm font-semibold'>{label}</h3>
          <p
            className='text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap'
            dir='auto'
          >
            {text}
          </p>
        </section>
      ))}
      <div className='flex justify-end'>
        <Button
          variant='destructive'
          size='sm'
          onClick={() => setConfirm(true)}
        >
          {t('Delete')}
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={(open) => {
          if (!remove.isPending) setConfirm(open)
        }}
        destructive
        title={t('Permanently delete this conversation?')}
        desc={
          <>
            <p className='break-all'>
              {row.username} #{row.user_id} · {row.model} ·{' '}
              {formatTimestamp(row.at)}
            </p>
            <p>{t('This action cannot be undone.')}</p>
          </>
        }
        confirmText={t('Delete')}
        isLoading={remove.isPending}
        handleConfirm={() => remove.mutate()}
      />
    </div>
  )
}

function ReviewList({ kind }: { kind: ReviewKind }) {
  const { t, i18n } = useTranslation()
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(30)
  const [selected, setSelected] = useState<Row>()
  const sharing = kind === 'sharing-review'
  const viewer = useAuthStore((s) => s.auth.user?.id)
  const searchTerm = useDebounce(sharing ? '' : filter.trim(), 250)
  const query = useInfiniteQuery({
    queryKey: ['admin-review-list', viewer, kind, searchTerm],
    initialPageParam: '0',
    queryFn: async ({ signal, pageParam }) =>
      requireServerSuccess(
        (
          await api.get<{ success: boolean; data: Row[] }>(`/api/log/${kind}`, {
            signal,
            params: sharing
              ? undefined
              : { before: pageParam, search: searchTerm },
          })
        ).data
      ).data,
    getNextPageParam: (last) =>
      !sharing && last.length === 30 ? last.at(-1)?.cursor : undefined,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  const number = (n?: number) => formatNumber(n, toIntlLocale(i18n.language))
  if (selected) {
    return (
      <div className='space-y-4'>
        <Button
          variant='outline'
          size='sm'
          onClick={() => setSelected(undefined)}
        >
          {t('Back')}
        </Button>
        <Conversation
          row={selected}
          onDeleted={() => {
            setSelected(undefined)
            void query.refetch()
          }}
        />
      </div>
    )
  }
  const term = filter.trim().toLowerCase()
  const rows = (query.data?.pages.flat() ?? []).filter(
    (r) =>
      !sharing ||
      !term ||
      String(r.user_id) === term ||
      r.username.toLowerCase().includes(term)
  )
  const search = [
    t('Username'),
    t('User ID'),
    ...(!sharing ? [t('Model')] : []),
  ].join(' / ')
  return (
    <>
      <div className='mb-3 flex items-center gap-2'>
        <Input
          type='search'
          maxLength={64}
          aria-label={search}
          placeholder={search}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value)
            setLimit(30)
          }}
        />
        <Button
          variant='outline'
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {t('Refresh')}
        </Button>
      </div>
      {query.isPending && <LoadingState />}
      {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
      {query.isSuccess && rows.length === 0 && (
        <p className='text-muted-foreground py-8 text-center text-sm'>
          {t('No data')}
        </p>
      )}
      {rows.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('User')}</TableHead>
              <TableHead>{t('API Key')} ID</TableHead>
              {sharing ? (
                <>
                  <TableHead>{t('Requests')}</TableHead>
                  <TableHead>{t('Subnets')}</TableHead>
                  <TableHead>{t('Network switches')}</TableHead>
                </>
              ) : (
                <TableHead>{t('Model')}</TableHead>
              )}
              <TableHead>{t('Time')}</TableHead>
              <TableHead>{sharing ? t('Status') : t('Details')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, sharing ? limit : undefined).map((r) => (
              <TableRow key={r.id ?? `${r.user_id}-${r.key_id}`}>
                <TableCell>
                  {r.username} #{r.user_id}
                </TableCell>
                <TableCell>#{r.key_id}</TableCell>
                {sharing ? (
                  <>
                    <TableCell>{number(r.calls)}</TableCell>
                    <TableCell>{number(r.networks)}</TableCell>
                    <TableCell>{number(r.switches)}</TableCell>
                  </>
                ) : (
                  <TableCell className='max-w-60 truncate' title={r.model}>
                    {r.model}
                  </TableCell>
                )}
                <TableCell>{formatTimestamp(r.at)}</TableCell>
                <TableCell>
                  {sharing &&
                    (r.flagged ? (
                      <span className='font-semibold text-amber-700 dark:text-amber-300'>
                        {t('Needs review')}
                      </span>
                    ) : (
                      t('Below threshold')
                    ))}
                  {!sharing && (
                    <Button
                      size='sm'
                      variant='outline'
                      onClick={() => setSelected(r)}
                    >
                      {t('View')}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {((sharing && rows.length > limit) || query.hasNextPage) && (
        <Button
          className='mt-3'
          size='sm'
          variant='outline'
          disabled={query.isFetching}
          onClick={() => {
            if (sharing) setLimit(limit + 30)
            else void query.fetchNextPage()
          }}
        >
          {t('Load more')}
        </Button>
      )}
    </>
  )
}

export function ReviewSection({ kind }: { kind: ReviewKind }) {
  const { t } = useTranslation()
  const { status, loading } = useStatus()
  if (loading) return <LoadingState />
  if (!activePlugins(status?.business_plugins).includes(kind)) {
    return <p>{t('Plugin disabled')}</p>
  }
  return (
    <section className='bg-card mx-auto w-full max-w-6xl min-w-0 rounded-2xl border p-4 sm:p-6'>
      <p className='text-muted-foreground mb-4 text-sm'>
        {kind === 'sharing-review'
          ? t(
              'This node, last 10 minutes, up to 50,000 calls. Review keys with 4 switches or 4 subnets across 6+ calls. VPNs can cause false positives.'
            )
          : t(
              'Conversation text is kept until manually deleted. Older records may be incomplete. Credentials are masked where detected.'
            )}
      </p>
      <ReviewList key={kind} kind={kind} />
    </section>
  )
}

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
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '@/components/ui/combobox'
import { Field, FieldLabel } from '@/components/ui/field'
import { searchUsers } from '@/features/users/api'
import type { User } from '@/features/users/types'
import { useDebounce } from '@/hooks/use-debounce'
import { requireServerSuccess } from '@/lib/server-error-message'

type RuleUser = Pick<User, 'id' | 'username'>
type QuotaExpirationUserSearchProps = {
  disabled: boolean
  excludedUserIds: ReadonlySet<number>
  label?: string
  onSelect: (user: RuleUser) => void
}

export function QuotaExpirationUserSearch(
  props: QuotaExpirationUserSearchProps
) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const keyword = input.trim()
  const debouncedKeyword = useDebounce(keyword, 250)
  const ready = keyword !== '' && keyword === debouncedKeyword
  const result = useQuery({
    queryKey: ['business', 'quota-expiration', 'user-search', debouncedKeyword],
    enabled: open && ready && !props.disabled,
    queryFn: async () => {
      const response = requireServerSuccess(
        await searchUsers({ keyword: debouncedKeyword, page_size: 15 })
      )
      return (response.data?.items ?? []).map(({ id, username }) => ({
        id,
        username,
      }))
    },
    meta: { errorToast: false },
  })
  const users = ready
    ? (result.data ?? []).filter((user) => !props.excludedUserIds.has(user.id))
    : []
  let emptyText = t('No results found')
  if (!keyword) emptyText = t('Search by username or user ID')
  else if (!ready || result.isFetching) emptyText = t('Loading...')
  else if (result.isError) emptyText = t('Failed to search users')

  return (
    <Field data-disabled={props.disabled || undefined}>
      <FieldLabel htmlFor={id}>
        {t(props.label ?? 'Add a user exception')}
      </FieldLabel>
      <Combobox<RuleUser>
        items={users}
        itemToStringLabel={(user) => user.username}
        filter={null}
        disabled={props.disabled}
        open={open && !props.disabled}
        onOpenChange={setOpen}
        value={null}
        inputValue={input}
        onInputValueChange={(value, details) => {
          if (details.reason === 'input-change') setInput(value)
        }}
        onValueChange={(user) => {
          if (!user) return
          props.onSelect(user)
          setInput('')
          setOpen(false)
        }}
      >
        <ComboboxInput
          id={id}
          placeholder={t('Search by username or user ID')}
          disabled={props.disabled}
          showTrigger={false}
          className='w-full'
          onKeyDown={(event) => {
            if (event.key === 'Enter' && users.length === 0) {
              event.preventDefault()
            }
          }}
        />
        <ComboboxContent>
          <ComboboxEmpty>{emptyText}</ComboboxEmpty>
          <ComboboxList>
            {(user: RuleUser) => (
              <ComboboxItem
                key={user.id}
                value={user}
                aria-label={`${user.username} #${user.id}`}
              >
                <span className='min-w-0 flex-1 break-all'>
                  {user.username}
                </span>
                <span className='text-muted-foreground shrink-0 text-xs'>
                  #{user.id}
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  )
}

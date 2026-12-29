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
import { useFormContext } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { MultiSelect } from '@/components/multi-select'
import { Button } from '@/components/ui/button'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { getGroups } from '@/features/subscriptions/api'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import type { CampaignForm } from '../lib/campaign'

export function SpendGroupsField(props: { disabled: boolean }) {
  const { t } = useTranslation()
  const { control } = useFormContext<CampaignForm>()
  const userId = useAuthStore((s) => s.auth.user?.id)
  const groups = useQuery({
    queryKey: ['campaign-groups', userId],
    queryFn: async () => requireServerSuccess(await getGroups()).data ?? [],
    enabled: !props.disabled,
    meta: { errorToast: false },
  })
  return (
    <FormField
      control={control}
      name='spendGroups'
      render={({ field }) => (
        <FormItem className='min-w-0'>
          <FormLabel>{t('Spend groups')}</FormLabel>
          <FormControl>
            <MultiSelect
              options={(groups.data ?? []).map((name) => ({
                value: name,
                label: name,
              }))}
              selected={field.value}
              onChange={field.onChange}
              disabled={props.disabled || !groups.isSuccess}
              placeholder={
                groups.isPending && !props.disabled
                  ? t('Loading...')
                  : t('All Groups')
              }
            />
          </FormControl>
          <FormDescription className='text-xs'>
            {t(
              'Leave empty for all groups. Net spend combines usage minus refunds across the selected request groups during this campaign.'
            )}
          </FormDescription>
          {groups.isError && !props.disabled && (
            <div
              role='alert'
              className='text-destructive flex items-center gap-2 text-sm'
            >
              {getServerErrorMessage(groups.error)}
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => void groups.refetch()}
              >
                {t('Retry')}
              </Button>
            </div>
          )}
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

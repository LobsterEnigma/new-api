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
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useFieldArray, useForm, type Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { FieldGroup, FieldLegend, FieldSet } from '@/components/ui/field'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import {
  getQuotaExpirationPolicy,
  QUOTA_EXPIRATION_MAX_DAYS,
  QUOTA_EXPIRATION_MAX_OVERRIDES,
  quotaExpirationForm,
  quotaExpirationQueryKey,
  saveQuotaExpirationPolicy,
  type QuotaExpirationFormValues,
  type QuotaExpirationPolicy,
} from './quota-expiration'
import { QuotaExpirationBackfill } from './QuotaExpirationBackfill'
import { QuotaExpirationUserSearch } from './QuotaExpirationUserSearch'
import { QuotaExpirySchedule } from './QuotaExpirySchedule'

type QuotaExpirationFormProps = {
  policy: QuotaExpirationPolicy
  disabled: boolean
}

export function QuotaExpirationSettings(props: { disabled: boolean }) {
  const policy = useQuery({
    queryKey: quotaExpirationQueryKey,
    queryFn: getQuotaExpirationPolicy,
    refetchInterval: 60_000,
  })
  if (policy.isPending) return <LoadingState size='sm' inline />
  if (!policy.data) {
    return (
      <ErrorState className='min-h-32' onRetry={() => void policy.refetch()} />
    )
  }
  return <QuotaExpirationForm policy={policy.data} disabled={props.disabled} />
}

function QuotaExpirationForm(props: QuotaExpirationFormProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const form = useForm<QuotaExpirationFormValues>({
    resolver: zodResolver(quotaExpirationForm),
    defaultValues: {
      default_days: String(props.policy.default_days),
      overrides: props.policy.overrides.map((rule) => ({
        ...rule,
        days: String(rule.days),
      })),
    },
  })
  const [selected, setSelected] = useState<{
    id: number
    username: string
  } | null>(null)
  const nextDates = new Map(
    props.policy.overrides.map((rule) => [rule.user_id, rule.next_expiry])
  )
  const overrides = useFieldArray({ control: form.control, name: 'overrides' })
  const save = useMutation({
    mutationFn: saveQuotaExpirationPolicy,
    onSuccess: (policy) => {
      queryClient.setQueryData(quotaExpirationQueryKey, policy)
      form.reset({
        default_days: String(policy.default_days),
        overrides: policy.overrides.map((rule) => ({
          ...rule,
          days: String(rule.days),
        })),
      })
      toast.success(t('Settings updated successfully'))
    },
    onError: (error) =>
      handleServerError(error, t('Failed to update settings')),
  })
  const disabled = props.disabled || save.isPending

  return (
    <Form {...form}>
      <form
        className='bg-muted/30 rounded-lg border px-4 py-4'
        onSubmit={form.handleSubmit((value) => save.mutate(value))}
        noValidate
      >
        <FieldGroup className='gap-5'>
          <QuotaExpirationDaysField
            control={form.control}
            name='default_days'
            label={t('Default validity (days)')}
            description={t('Use 0 for no expiration.')}
            disabled={disabled}
          />
          <FieldSet className='gap-3'>
            <FieldLegend variant='label' className='mb-0'>
              {t('User exceptions')}
            </FieldLegend>
            <p className='text-muted-foreground text-sm'>
              {t('Each exception replaces the default for that user.')}
            </p>
            {overrides.fields.length > 0 && (
              <ul className='bg-background divide-y rounded-md border'>
                {overrides.fields.map((rule, index) => (
                  <li
                    key={rule.id}
                    className='grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_8rem_auto]'
                  >
                    <div className='col-span-2 min-w-0 sm:col-span-1'>
                      <p className='truncate text-sm font-medium'>
                        {rule.username || t('User')}
                      </p>
                      <p className='text-muted-foreground text-xs'>
                        {t('User ID')} #{rule.user_id}
                      </p>
                      {nextDates.get(rule.user_id) && (
                        <p className='mt-1 text-xs tabular-nums'>
                          {t('Next expiry')} ·{' '}
                          {formatTimestampToDate(nextDates.get(rule.user_id))}
                        </p>
                      )}
                      <Button
                        type='button'
                        variant='link'
                        size='sm'
                        className='h-auto px-0 text-xs'
                        disabled={disabled}
                        onClick={() =>
                          setSelected({
                            id: rule.user_id,
                            username: rule.username,
                          })
                        }
                      >
                        {t('Expiry details')}
                      </Button>
                    </div>
                    <QuotaExpirationDaysField
                      control={form.control}
                      name={`overrides.${index}.days`}
                      label={t('Validity (days)')}
                      disabled={disabled}
                    />
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      className='self-end'
                      aria-label={t('Remove exception for {{user}}', {
                        user: rule.username || String(rule.user_id),
                      })}
                      onClick={() => overrides.remove(index)}
                      disabled={disabled}
                    >
                      <Trash2 aria-hidden='true' />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <QuotaExpirationUserSearch
              disabled={
                disabled ||
                overrides.fields.length >= QUOTA_EXPIRATION_MAX_OVERRIDES
              }
              excludedUserIds={
                new Set(overrides.fields.map((rule) => rule.user_id))
              }
              onSelect={(user) => {
                overrides.append({
                  user_id: user.id,
                  username: user.username,
                  days: form.getValues('default_days'),
                })
              }}
            />
            {overrides.fields.length >= QUOTA_EXPIRATION_MAX_OVERRIDES && (
              <p className='text-muted-foreground text-sm'>
                {t('You can set up to 500 user exceptions.')}
              </p>
            )}
          </FieldSet>
          <div>
            <Button
              type='submit'
              size='sm'
              disabled={disabled || !form.formState.isDirty}
            >
              {save.isPending && <Spinner data-icon='inline-start' />}
              {t('Save changes')}
            </Button>
          </div>
          <div className='border-t pt-4'>
            <QuotaExpirationUserSearch
              label='Find expiry details for any user'
              disabled={disabled}
              excludedUserIds={new Set()}
              onSelect={setSelected}
            />
          </div>
          <QuotaExpirationBackfill
            defaultDays={props.policy.default_days}
            disabled={disabled}
          />
        </FieldGroup>
      </form>
      {selected && (
        <QuotaExpirySchedule
          user={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </Form>
  )
}

type QuotaExpirationDaysFieldProps = {
  control: Control<QuotaExpirationFormValues>
  name: 'default_days' | `overrides.${number}.days`
  label: string
  disabled: boolean
  description?: string
}

function QuotaExpirationDaysField(props: QuotaExpirationDaysFieldProps) {
  const { t } = useTranslation()
  return (
    <FormField
      control={props.control}
      name={props.name}
      render={({ field, fieldState }) => (
        <FormItem>
          <FormLabel>{props.label}</FormLabel>
          <FormControl>
            <Input
              {...field}
              className='w-full max-w-40'
              type='number'
              inputMode='numeric'
              min={0}
              max={QUOTA_EXPIRATION_MAX_DAYS}
              step={1}
              disabled={props.disabled}
            />
          </FormControl>
          {props.description && (
            <FormDescription>{props.description}</FormDescription>
          )}
          <FormMessage>
            {fieldState.error?.message
              ? t(fieldState.error.message)
              : undefined}
          </FormMessage>
        </FormItem>
      )}
    />
  )
}

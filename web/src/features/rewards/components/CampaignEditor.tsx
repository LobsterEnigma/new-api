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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormField,
  FormItem,
  FormLabel,
  FormControl,
} from '@/components/ui/form'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { getServerErrorMessage } from '@/lib/server-error-message'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { saveCampaign } from '../api'
import {
  type CampaignForm,
  campaignSchema,
  campaignDefaults,
  toCampaign,
} from '../lib/campaign'
import type { Campaign } from '../types'
import { CampaignField, DrawFields, RebateFields } from './CampaignFields'

type Props = {
  kinds?: Campaign['kind'][]
  campaign?: Campaign
  now: number
  onClose: () => void
  onRefresh: () => void
}
export function CampaignEditor(props: Props) {
  const { t } = useTranslation()
  const formId = useId()
  const client = useQueryClient()
  const c = props.campaign
  // If an open editor crosses the deadline, submit edits for the server
  // to reject rather than silently dropping them and saving only the switch.
  const [locked] = useState(c?.kind === 'rebate' && props.now >= c.end_at)
  const form = useForm<CampaignForm>({
    defaultValues: {
      ...campaignDefaults(c),
      kind: c?.kind ?? props.kinds?.[0] ?? 'draw',
    },
    // Locked campaigns submit only the switch, never the disabled amounts.
    resolver: locked ? undefined : zodResolver(campaignSchema),
  })
  const kind = useWatch({ control: form.control, name: 'kind' })
  const currency = useSystemConfigStore((state) => state.config.currency)
  const [initialCurrency] = useState(currency)
  const currencyChanged =
    kind !== 'gift' &&
    (initialCurrency.quotaDisplayType !== currency.quotaDisplayType ||
      initialCurrency.quotaPerUnit !== currency.quotaPerUnit ||
      initialCurrency.usdExchangeRate !== currency.usdExchangeRate ||
      initialCurrency.customCurrencyExchangeRate !==
        currency.customCurrencyExchangeRate ||
      initialCurrency.customCurrencySymbol !== currency.customCurrencySymbol)
  const blocked = currencyChanged && !locked
  const save = useMutation({
    mutationFn: saveCampaign,
    meta: { errorToast: false },
    onSuccess: async () => {
      toast.success(t('Saved successfully'))
      props.onRefresh()
      props.onClose()
      await client.invalidateQueries({ queryKey: ['rewards'] })
    },
  })
  function onSubmit(data: CampaignForm) {
    if (blocked) return
    save.mutate(
      locked && c ? { ...c, enabled: data.enabled } : toCampaign(data, c)
    )
  }
  const descriptions = {
    draw: t(
      'Thresholds use wallet currency. Costs and prizes use whole quota units. Times are local.'
    ),
    rebate: t(
      'Enter amounts in the wallet currency. Check the effective amounts before saving. Times are local.'
    ),
    gift: t('Use whole quota units and local time.'),
  }
  return (
    <Dialog
      open
      title={c ? t('Edit campaign') : t('Create campaign')}
      description={descriptions[kind]}
      onOpenChange={(open) => {
        if (!open && !save.isPending) props.onClose()
      }}
      footer={
        <div className='flex w-full flex-wrap items-center justify-end gap-2'>
          {blocked && (
            <p role='alert' className='text-destructive'>
              {t(
                'Wallet settings changed. Reopen the editor to check amounts.'
              )}
            </p>
          )}
          {save.isError && (
            <p role='alert' className='text-destructive w-full wrap-anywhere'>
              {getServerErrorMessage(save.error)}
            </p>
          )}
          <Button
            variant='outline'
            disabled={save.isPending}
            onClick={props.onClose}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form={formId}
            disabled={save.isPending || blocked}
          >
            {save.isPending ? t('Saving...') : t('Save')}
          </Button>
        </div>
      }
    >
      <Form {...form}>
        <form
          id={formId}
          noValidate
          onSubmit={form.handleSubmit(onSubmit)}
          className='space-y-4'
        >
          <FormField
            control={form.control}
            name='enabled'
            render={({ field }) => (
              <FormItem className='flex items-center justify-between'>
                <FormLabel>{t('Enabled')}</FormLabel>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    disabled={save.isPending}
                  />
                </FormControl>
              </FormItem>
            )}
          />
          <fieldset
            className='min-w-0 space-y-4'
            disabled={locked || save.isPending}
          >
            <div className='grid gap-3 sm:grid-cols-[1fr_2fr]'>
              <FormField
                control={form.control}
                name='kind'
                render={({ field }) => (
                  <FormItem className='content-start'>
                    <FormLabel>{t('Type')}</FormLabel>
                    <FormControl>
                      <NativeSelect
                        {...field}
                        onChange={(e) => {
                          // Gifts and rebates use different input units for fixed awards.
                          form.setValue('fixed', '')
                          field.onChange(e)
                        }}
                        disabled={!!c}
                        className='w-full'
                      >
                        {(!props.kinds || props.kinds.includes('draw')) && (
                          <NativeSelectOption value='draw'>
                            {t('Random draw')}
                          </NativeSelectOption>
                        )}
                        {(!props.kinds || props.kinds.includes('rebate')) && (
                          <NativeSelectOption value='rebate'>
                            {t('Rebate')}
                          </NativeSelectOption>
                        )}
                        {(!props.kinds || props.kinds.includes('gift')) && (
                          <NativeSelectOption value='gift'>
                            {t('Gift')}
                          </NativeSelectOption>
                        )}
                      </NativeSelect>
                    </FormControl>
                  </FormItem>
                )}
              />
              <CampaignField name='title' label={t('Title')} maxLength={80} />
            </div>
            <div className='grid gap-3 sm:grid-cols-2'>
              <CampaignField
                name='start'
                label={t('Start time')}
                type='datetime-local'
                step={1}
              />
              <CampaignField
                name='end'
                label={t('End time')}
                type='datetime-local'
                step={1}
              />
            </div>
            <div className='grid gap-3 sm:grid-cols-2'>
              <CampaignField
                name='allow'
                label={
                  kind === 'gift' ? t('Recipient IDs') : t('Allowed user IDs')
                }
              />
              <CampaignField name='deny' label={t('Excluded user IDs')} />
            </div>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Separate IDs with commas. Exclusions always win. Leave the allowed list empty for everyone except for gifts.'
              )}
            </p>
            {kind === 'draw' && !currencyChanged && (
              <DrawFields disabled={save.isPending} />
            )}
            {kind === 'gift' && (
              <CampaignField
                name='fixed'
                label={t('Gift amount')}
                type='number'
              />
            )}
            {kind === 'rebate' && !currencyChanged && (
              <RebateFields disabled={locked || save.isPending} />
            )}
          </fieldset>
        </form>
      </Form>
    </Dialog>
  )
}

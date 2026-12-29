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
import type { ComponentProps } from 'react'
import {
  useFormContext,
  useFieldArray,
  useWatch,
  type FieldPathByValue,
} from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  FormItem,
  FormControl,
  FormField,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'

import { useRewardFormat } from '../hooks/use-reward-format'
import { type CampaignForm, emptyPrize, basisPoints } from '../lib/campaign'
import { SpendGroupsField } from './SpendGroupsField'

type FieldProps = {
  name: FieldPathByValue<CampaignForm, string>
  label: string
  type?: ComponentProps<'input'>['type']
  step?: number
  maxLength?: number
}
export function CampaignField(props: FieldProps) {
  const { control } = useFormContext<CampaignForm>()
  return (
    <FormField
      control={control}
      name={props.name}
      render={({ field }) => (
        <FormItem className='min-w-0 content-start'>
          <FormLabel>{props.label}</FormLabel>
          <FormControl>
            <Input
              {...field}
              type={props.type}
              step={props.step}
              maxLength={props.maxLength}
              className='h-9'
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}
export function DrawFields(props: { disabled: boolean }) {
  const { t } = useTranslation()
  const { control } = useFormContext<CampaignForm>()
  const { percent } = useRewardFormat()
  const prizes = useFieldArray({ control, name: 'prizes' })
  const [entry, free] = useWatch({
    control,
    name: ['drawThreshold', 'freeThreshold'],
  })
  const rows = useWatch({ control, name: 'prizes' })
  const total = rows.reduce((sum, p) => sum + (basisPoints(p.percent) || 0), 0)
  return (
    <>
      <div className='grid gap-3 sm:grid-cols-2'>
        <CampaignField
          name='cost'
          label={t('Cost per draw (0 = free)')}
          type='number'
        />
        <CampaignField
          name='limit'
          label={t('Draw limit per user')}
          type='number'
        />
      </div>
      <div className='grid gap-3 sm:grid-cols-2'>
        <CampaignField
          name='drawThreshold'
          label={t('Draw entry threshold')}
          type='number'
        />
        <CampaignField
          name='freeThreshold'
          label={t('Free draw threshold')}
          type='number'
        />
      </div>
      <p className='text-muted-foreground text-xs'>
        {t(
          'Enter net spend in quota units. Leave a threshold blank or set it to 0 to disable it.'
        )}
      </p>
      {Number(free) > 0 && (
        <CampaignField
          name='freeLimit'
          label={t('Free draw limit (0 = all remaining draws)')}
          type='number'
        />
      )}
      {(Number(entry) > 0 || Number(free) > 0) && (
        <SpendGroupsField disabled={props.disabled} />
      )}
      {prizes.fields.map((row, index) => (
        <fieldset
          key={row.id}
          className='grid min-w-0 grid-cols-2 gap-3 rounded-xl border p-3 sm:grid-cols-3'
        >
          <div className='col-span-2 sm:col-span-1'>
            <CampaignField
              name={`prizes.${index}.name`}
              label={t('Prize name')}
              maxLength={40}
            />
          </div>
          <CampaignField
            name={`prizes.${index}.quota`}
            label={t('Quota')}
            type='number'
          />
          <CampaignField
            name={`prizes.${index}.percent`}
            label={t('Probability (%)')}
            type='number'
            step={0.01}
          />
          {prizes.fields.length > 1 && (
            <Button
              className='col-span-full justify-self-end'
              type='button'
              variant='ghost'
              size='sm'
              onClick={() => prizes.remove(index)}
            >
              {t('Remove')}
            </Button>
          )}
        </fieldset>
      ))}
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <Button
          variant='outline'
          type='button'
          onClick={() => prizes.append(emptyPrize)}
          disabled={prizes.fields.length >= 20}
        >
          {t('Add prize')}
        </Button>
        <span className='text-sm tabular-nums' aria-live='polite'>
          {total > 10000
            ? t('Total probability cannot exceed 100%')
            : t('No prize: {{percent}}', { percent: percent(10000 - total) })}
        </span>
      </div>
    </>
  )
}
export function RebateFields(props: { disabled: boolean }) {
  const { t } = useTranslation()
  const { control } = useFormContext<CampaignForm>()
  const mode = useWatch({ control, name: 'mode' })
  return (
    <>
      <div className='grid gap-3 sm:grid-cols-2'>
        <CampaignField
          name='threshold'
          label={t('Net spend threshold')}
          type='number'
        />
        <CampaignField
          name='rebateCap'
          label={t('Rebate cap per user (0 = unlimited)')}
          type='number'
        />
      </div>
      <SpendGroupsField disabled={props.disabled} />
      <div className='grid gap-3 sm:grid-cols-2'>
        <FormField
          control={control}
          name='mode'
          render={({ field }) => (
            <FormItem className='content-start'>
              <FormLabel>{t('Rebate type')}</FormLabel>
              <FormControl>
                <NativeSelect {...field} className='w-full'>
                  <NativeSelectOption value='fixed'>
                    {t('Fixed amount')}
                  </NativeSelectOption>
                  <NativeSelectOption value='rate'>
                    {t('Percentage')}
                  </NativeSelectOption>
                </NativeSelect>
              </FormControl>
            </FormItem>
          )}
        />
        {mode === 'fixed' ? (
          <CampaignField name='fixed' label={t('Fixed amount')} type='number' />
        ) : (
          <CampaignField
            name='rate'
            label={t('Rebate rate (%)')}
            type='number'
            step={0.01}
          />
        )}
      </div>
      <p className='text-muted-foreground text-xs'>
        {t(
          'Requires consumption logging. Terms lock at the start. Rebates settle once at the end.'
        )}
      </p>
    </>
  )
}

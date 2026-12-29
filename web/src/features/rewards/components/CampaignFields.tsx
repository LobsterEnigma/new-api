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
import { FieldSet, FieldLegend } from '@/components/ui/field'
import {
  FormItem,
  FormControl,
  FormField,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { getCurrencyLabel } from '@/lib/currency'

import { useRewardFormat } from '../hooks/use-reward-format'
import {
  type CampaignForm,
  adjustedWinRate,
  basisPoints,
  emptyPrize,
  isValidPercent,
  maxDrawAdjustments,
  type WalletAmountFieldName,
  walletAmountUnits,
} from '../lib/campaign'
import { SpendGroupsField } from './SpendGroupsField'

type FieldProps = {
  name: FieldPathByValue<CampaignForm, string>
  label: string
  type?: ComponentProps<'input'>['type']
  step?: number
  inputMode?: ComponentProps<'input'>['inputMode']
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
              inputMode={props.inputMode}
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
  const [entryText, freeText] = useWatch({
    control,
    name: ['drawThreshold', 'freeThreshold'],
  })
  const entry = walletAmountUnits('drawThreshold', entryText)
  const free = walletAmountUnits('freeThreshold', freeText)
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
        <WalletAmountField
          name='drawThreshold'
          label={t('Draw entry threshold')}
        />
        <WalletAmountField
          name='freeThreshold'
          label={t('Free draw threshold')}
        />
      </div>
      <p className='text-muted-foreground text-xs'>
        {t(
          'Only net spend during this campaign counts toward both thresholds. Leave blank or enter 0 to disable a threshold.'
        )}
      </p>
      {free > 0 && (
        <CampaignField
          name='freeLimit'
          label={t('Free draw limit (0 = all remaining draws)')}
          type='number'
        />
      )}
      {(entry > 0 || free > 0) && (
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
      <DrawAdjustments
        total={
          total <= 10000 && rows.every((row) => isValidPercent(row.percent))
            ? total
            : null
        }
      />
    </>
  )
}

function DrawAdjustments(props: { total: number | null }) {
  const { t } = useTranslation()
  const { control } = useFormContext<CampaignForm>()
  const adjustments = useFieldArray({ control, name: 'adjustments' })
  return (
    <FieldSet className='min-w-0 gap-3'>
      <FieldLegend variant='label'>{t('Win rate by user')}</FieldLegend>
      <p className='text-muted-foreground text-xs'>
        {t(
          'Changes apply to the total win rate. Relative prize weights stay the same.'
        )}
      </p>
      {adjustments.fields.map((row, index) => (
        <FieldSet
          key={row.id}
          className='grid min-w-0 gap-3 rounded-lg border p-3 sm:grid-cols-2'
        >
          <CampaignField
            name={`adjustments.${index}.userId`}
            label={t('User ID')}
            type='number'
          />
          <CampaignField
            name={`adjustments.${index}.delta`}
            label={t('Change (percentage points)')}
          />
          <div className='col-span-full flex flex-wrap items-center gap-2'>
            {props.total !== null && (
              <WinRatePreview total={props.total} index={index} />
            )}
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='ms-auto'
              onClick={() => adjustments.remove(index)}
            >
              {t('Remove')}
            </Button>
          </div>
        </FieldSet>
      ))}
      <Button
        type='button'
        variant='outline'
        className='self-start'
        disabled={adjustments.fields.length >= maxDrawAdjustments}
        onClick={() => adjustments.append({ userId: '', delta: '' })}
      >
        {t('Add adjustment')}
      </Button>
    </FieldSet>
  )
}

function WinRatePreview(props: { total: number; index: number }) {
  const { t } = useTranslation()
  const { percent } = useRewardFormat()
  const { control } = useFormContext<CampaignForm>()
  const delta = useWatch({ control, name: `adjustments.${props.index}.delta` })
  const rate = adjustedWinRate(props.total, delta)
  if (rate === null) return null
  return (
    <output className='text-sm tabular-nums'>
      {t('Win rate: {{percent}}', { percent: percent(rate) })}
    </output>
  )
}

function WalletAmountField({
  name,
  label,
}: {
  name: WalletAmountFieldName
  label: string
}) {
  const { t } = useTranslation()
  const { wallet } = useRewardFormat()
  const { control } = useFormContext<CampaignForm>()
  const value = useWatch({ control, name })
  // A number input turns malformed text into '', which means no cap.
  const units = walletAmountUnits(name, value)
  return (
    <div className='min-w-0 space-y-1'>
      <CampaignField
        name={name}
        label={`${label} (${getCurrencyLabel()})`}
        type='text'
        inputMode='decimal'
      />
      {Number.isFinite(units) && units > 0 && (
        <p className='text-muted-foreground text-xs tabular-nums'>
          {t('Effective amount: {{amount}}', { amount: wallet(units) })}
        </p>
      )}
    </div>
  )
}
export function RebateFields(props: { disabled: boolean }) {
  const { t } = useTranslation()
  const { control } = useFormContext<CampaignForm>()
  const mode = useWatch({ control, name: 'mode' })
  return (
    <>
      <div className='grid gap-3 sm:grid-cols-2'>
        <WalletAmountField name='threshold' label={t('Net spend threshold')} />
        <WalletAmountField
          name='rebateCap'
          label={t('Rebate cap per user (0 = unlimited)')}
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
          <WalletAmountField name='fixed' label={t('Fixed amount')} />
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
          'Requires consumption logging. Changes apply to the entire campaign. Rebates settle once after it ends.'
        )}
      </p>
    </>
  )
}

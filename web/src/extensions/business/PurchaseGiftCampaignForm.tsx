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
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { getAdminPlans } from '@/features/subscriptions/api'
import { SettingsSwitchField } from '@/features/system-settings/components/settings-form-layout'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatLocalCurrencyAmount,
  formatQuotaWithCurrency,
} from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  purchaseGiftCampaignForm,
  importPurchaseGiftCodes,
  parsePurchaseGiftCodeInput,
  purchaseGiftQueryKey,
  savePurchaseGiftCampaign,
  type PurchaseGiftCampaign,
  type PurchaseGiftCampaignForm as FormValues,
} from './purchase-gift-admin'

type Props = {
  campaign?: PurchaseGiftCampaign
  disabled: boolean
  onClose: () => void
  pluginId?: string
}

export function PurchaseGiftCampaignForm(props: Props) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const form = useForm<FormValues>({
    resolver: zodResolver(purchaseGiftCampaignForm),
    defaultValues: {
      label: props.campaign?.label ?? '',
      description: props.campaign?.description ?? '',
      kind: props.campaign?.kind ?? 'topup',
      trigger:
        props.campaign?.trigger === 'payment_amount'
          ? 'payment_amount'
          : 'credited_quota',
      target_quota: props.campaign?.target_quota
        ? String(props.campaign.target_quota)
        : '',
      target_amount: props.campaign?.target_amount_cents
        ? (props.campaign.target_amount_cents / 100).toFixed(2)
        : '',
      plan_id: props.campaign?.plan_id ? String(props.campaign.plan_id) : '',
      enabled: props.campaign?.enabled ?? false,
      codes: '',
      required_level: props.campaign?.required_level
        ? String(props.campaign.required_level)
        : '0',
      first_top_up_only: props.campaign?.first_top_up_only ?? false,
      bonus_quota: props.campaign?.bonus_quota
        ? String(props.campaign.bonus_quota)
        : '0',
      starts: props.campaign?.starts
        ? new Date(props.campaign.starts * 1000).toISOString().slice(0, 10)
        : '',
      ends: props.campaign?.ends
        ? new Date(props.campaign.ends * 1000).toISOString().slice(0, 10)
        : '',
    },
  })
  const kind = useWatch({ control: form.control, name: 'kind' })
  const trigger = useWatch({ control: form.control, name: 'trigger' })
  const quota = Number(
    useWatch({ control: form.control, name: 'target_quota' })
  )
  const amount = Number(
    useWatch({ control: form.control, name: 'target_amount' })
  )
  const plans = useQuery({
    queryKey: ['admin-subscription-plans', 'purchase-gifts'],
    queryFn: async () => requireServerSuccess(await getAdminPlans()).data ?? [],
    enabled: kind === 'subscription',
    meta: { errorToast: false },
  })
  const save = useMutation({
    mutationFn: async (value: FormValues) => {
      const toTimestamp = (date: string) =>
        date ? Math.floor(new Date(`${date}T00:00:00Z`).getTime() / 1000) : 0
      const codes = parsePurchaseGiftCodeInput(value.codes)
      const campaign = await savePurchaseGiftCampaign({
        id: props.campaign?.id ?? 0,
        enabled: value.enabled,
        kind: value.kind,
        trigger:
          value.kind === 'topup' && value.trigger === 'payment_amount'
            ? 'payment_amount'
            : '',
        target_quota:
          value.kind === 'topup' && value.trigger === 'credited_quota'
            ? Number(value.target_quota)
            : 0,
        target_amount_cents:
          value.kind === 'topup' && value.trigger === 'payment_amount'
            ? Math.round(Number(value.target_amount) * 100)
            : 0,
        plan_id: value.kind === 'subscription' ? Number(value.plan_id) : 0,
        label: value.label,
        description: value.description,
        plugin_id:
          props.pluginId ?? props.campaign?.plugin_id ?? 'purchase-gifts',
        required_level:
          props.pluginId === 'level-campaigns'
            ? Number(value.required_level || 0)
            : 0,
        first_top_up_only:
          props.pluginId === 'first-topup' || value.first_top_up_only,
        bonus_quota: Number(value.bonus_quota || 0),
        starts: toTimestamp(value.starts),
        ends: toTimestamp(value.ends),
      })
      if (codes.length === 0) return { codesAdded: 0, codeImportFailed: false }
      try {
        const result = await importPurchaseGiftCodes(campaign.id, codes)
        return { codesAdded: result.added, codeImportFailed: false }
      } catch {
        return { codesAdded: 0, codeImportFailed: true }
      }
    },
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: purchaseGiftQueryKey })
      if (result.codeImportFailed) {
        toast.warning(
          t(
            'Campaign saved, but CDK import failed. Use Import gift codes to retry.'
          )
        )
      } else if (result.codesAdded > 0) {
        toast.success(
          t('Campaign saved. CDK codes added: {{count}}.', {
            count: result.codesAdded,
          })
        )
      } else {
        toast.success(t('Settings updated successfully'))
      }
      props.onClose()
    },
    onError: (error) =>
      handleServerError(error, t('Failed to update settings')),
  })
  const busy = props.disabled || save.isPending
  const kindItems = [
    { value: 'topup', label: t('Wallet top-up') },
    { value: 'subscription', label: t('Subscription plan') },
  ] as const
  const planItems = (plans.data ?? []).map(({ plan }) => ({
    value: String(plan.id),
    label: plan.title,
  }))

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) props.onClose()
      }}
      title={
        props.campaign
          ? t('Edit purchase gift campaign')
          : t('Add purchase gift campaign')
      }
      description={t(
        'A successful matching order receives one code while supplies last.'
      )}
    >
      <Form {...form}>
        <form
          className='space-y-4'
          onSubmit={form.handleSubmit((value) => save.mutate(value))}
          noValidate
        >
          <FormField
            control={form.control}
            name='label'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Public label')}</FormLabel>
                <FormControl>
                  <Input {...field} maxLength={120} disabled={busy} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='description'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('What the customer receives')}</FormLabel>
                <FormControl>
                  <Textarea {...field} maxLength={2000} disabled={busy} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          {props.pluginId === 'level-campaigns' && (
            <FormField
              control={form.control}
              name='required_level'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Minimum user level')}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      type='number'
                      min={1}
                      max={30}
                      disabled={busy}
                    />
                  </FormControl>
                  <FormDescription>
                    {t(
                      'Only users at this level or above can receive this activity reward.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}
          {(props.pluginId === 'level-campaigns' ||
            props.pluginId === 'first-topup') && (
            <FormField
              control={form.control}
              name='bonus_quota'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Bonus wallet quota')}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      type='number'
                      min={0}
                      step={1}
                      disabled={busy}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Added atomically after a successful matching top-up.')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}
          {props.pluginId === 'first-topup' && (
            <SettingsSwitchField
              controlId='first-top-up-only'
              label={t('Only reward the first successful top-up')}
              checked
              disabled={busy}
              onCheckedChange={() => undefined}
              description={t(
                'This activity is always limited to one successful top-up per user.'
              )}
            />
          )}
          {(props.pluginId === 'level-campaigns' ||
            props.pluginId === 'first-topup') && (
            <div className='grid gap-3 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='starts'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Starts on')}</FormLabel>
                    <FormControl>
                      <Input {...field} type='date' disabled={busy} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='ends'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Ends on')}</FormLabel>
                    <FormControl>
                      <Input {...field} type='date' disabled={busy} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          )}
          <FormField
            control={form.control}
            name='kind'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Qualifying purchase')}</FormLabel>
                <Select
                  items={kindItems}
                  value={field.value}
                  onValueChange={field.onChange}
                  disabled={busy}
                >
                  <FormControl>
                    <SelectTrigger className='w-full'>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent alignItemWithTrigger={false}>
                    {kindItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormItem>
            )}
          />
          {kind === 'topup' ? (
            <>
              <FormField
                control={form.control}
                name='trigger'
                render={({ field }) => {
                  const triggerItems = [
                    { value: 'payment_amount', label: t('Payment amount') },
                    {
                      value: 'credited_quota',
                      label: t('Credited quota units (legacy rule)'),
                    },
                  ] as const
                  return (
                    <FormItem>
                      <FormLabel>{t('Match top-up by')}</FormLabel>
                      <Select
                        items={triggerItems}
                        value={field.value}
                        onValueChange={field.onChange}
                        disabled={busy}
                      >
                        <FormControl>
                          <SelectTrigger className='w-full'>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent alignItemWithTrigger={false}>
                          {triggerItems.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FormItem>
                  )
                }}
              />
              {trigger === 'payment_amount' ? (
                <FormField
                  control={form.control}
                  name='target_amount'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Exact payment amount')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          inputMode='decimal'
                          placeholder='25.00'
                          disabled={busy}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Match the payment amount recorded on the top-up order, not the wallet quota added.'
                        )}
                        {Number.isFinite(amount) &&
                          amount > 0 &&
                          ` ${t('Payment amount preview: {{amount}}', {
                            amount: formatLocalCurrencyAmount(amount, {
                              locale,
                            }),
                          })}`}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ) : (
                <FormField
                  control={form.control}
                  name='target_quota'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t('Exact credited quota units (legacy rule)')}
                      </FormLabel>
                      <FormControl>
                        <Input {...field} inputMode='numeric' disabled={busy} />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Match the quota credited to the wallet after payment.'
                        )}
                        {Number.isSafeInteger(quota) &&
                          quota > 0 &&
                          ` ${t('Equivalent balance: {{amount}}', {
                            amount: formatQuotaWithCurrency(quota, { locale }),
                          })}`}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
            </>
          ) : (
            <FormField
              control={form.control}
              name='plan_id'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Subscription plan')}</FormLabel>
                  <Select
                    items={planItems}
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={busy || plans.isFetching}
                  >
                    <FormControl>
                      <SelectTrigger className='w-full'>
                        <SelectValue
                          placeholder={t('Select a subscription plan.')}
                        />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent alignItemWithTrigger={false}>
                      {planItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {plans.isError && (
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      onClick={() => void plans.refetch()}
                    >
                      {t('Retry')}
                    </Button>
                  )}
                  <FormMessage />
                </FormItem>
              )}
            />
          )}
          <FormField
            control={form.control}
            name='codes'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('CDK codes')}</FormLabel>
                <FormControl>
                  <Textarea
                    {...field}
                    rows={5}
                    autoComplete='off'
                    spellCheck={false}
                    disabled={busy}
                  />
                </FormControl>
                <FormDescription>
                  {t(
                    'Paste one code per line. Codes can belong to any external product or service. Leave blank to add inventory later.'
                  )}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='enabled'
            render={({ field }) => (
              <FormItem>
                <SettingsSwitchField
                  controlId='purchase-gift-campaign-enabled'
                  label={t('Enabled')}
                  checked={field.value}
                  disabled={busy}
                  onCheckedChange={field.onChange}
                />
              </FormItem>
            )}
          />
          <div className='flex flex-wrap justify-end gap-2'>
            <Button
              type='button'
              variant='outline'
              onClick={props.onClose}
              disabled={save.isPending}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='submit'
              disabled={
                busy || (kind === 'subscription' && !plans.data?.length)
              }
            >
              {t('Save changes')}
            </Button>
          </div>
        </form>
      </Form>
    </Dialog>
  )
}

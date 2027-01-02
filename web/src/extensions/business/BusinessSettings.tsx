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
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SettingsSwitchField } from '@/features/system-settings/components/settings-form-layout'
import { useSystemOptions } from '@/features/system-settings/hooks/use-system-options'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { PurchaseGiftSettings } from './PurchaseGiftSettings'
import { QuotaExpirationSettings } from './QuotaExpirationSettings'
import {
  importManifest,
  pluginIds,
  readRegistry,
  type Registry,
} from './registry'
import { ReviewButton } from './ReviewButton'
import { SaleSettings } from './SaleSettings'

function ReviewSchedule({
  saved,
  disabled,
  save,
}: {
  saved: string
  disabled: boolean
  save: (date: string) => void
}) {
  const { t } = useTranslation()
  const [date, setDate] = useState(saved)
  return (
    <form
      className='space-y-2'
      onSubmit={(e) => {
        e.preventDefault()
        save(date)
      }}
    >
      <label className='block text-sm' htmlFor='year-review-stop'>
        {t('Stop showing on')}
      </label>
      <div className='flex flex-wrap gap-2'>
        <Input
          type='date'
          id='year-review-stop'
          className='w-44'
          min='2026-01-01'
          max='9999-12-31'
          value={date}
          disabled={disabled}
          onChange={(e) => setDate(e.target.value)}
        />
        <Button
          type='button'
          variant='outline'
          disabled={!date || disabled}
          onClick={() => setDate('')}
        >
          {t('No end date')}
        </Button>
        <Button type='submit' disabled={saved === date || disabled}>
          {t('Save changes')}
        </Button>
      </div>
      <p className='text-muted-foreground text-xs'>
        {t(
          'Hidden from midnight UTC+8 on this date. Leave blank to keep showing.'
        )}
      </p>
    </form>
  )
}

export function BusinessSettings() {
  const { t } = useTranslation()
  const options = useSystemOptions()
  const update = useUpdateOption()
  const client = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [invalid, setInvalid] = useState(false)
  const [reading, setReading] = useState(false)
  const items = readRegistry(
    options.data?.data.find((item) => item.key === 'BusinessPlugins')?.value
  )
  if (options.isLoading) return <LoadingState />
  if (options.isError || !items) {
    return <ErrorState onRetry={() => void options.refetch()} />
  }
  const stop =
    options.data?.data.find((item) => item.key === 'YearReviewStopDate')
      ?.value ?? '2027-02-01'
  const busy = reading || update.isPending || options.isFetching
  const save = (next: Registry) => {
    setInvalid(false)
    update.mutate(
      { key: 'BusinessPlugins', value: JSON.stringify(next) },
      {
        onSuccess: () => {
          void client.invalidateQueries({ queryKey: STATUS_QUERY_KEY })
          void client.invalidateQueries({ queryKey: ['rewards'] })
        },
      }
    )
  }
  const names = {
    draw: t('Random draw'),
    gift: t('Gift'),
    rebate: t('Rebate'),
    'subscription-enhancer': t('Subscription groups'),
    'maintenance-mode': t('Maintenance mode'),
    'sharing-review': t('Redistribution review'),
    'conversation-review': t('API conversations'),
    'topup-history': t('User top-up records'),
    'quota-expiration': t('Top-up quota expiration'),
    'purchase-gifts': t('Purchase gifts'),
    'subscription-sale': t('Limited-time subscription prices'),
    'group-sale': t('Limited-time group rates'),
    'subscription-epay-cny': t('Epay subscription prices in CNY'),
    'reading-overview': t('Overview · Daily reading'),
    'year-review': t('Year in review'),
    'profile-ui': t('Profile studio'),
    'usage-ui': t('Usage logs studio'),
    'api-keys-ui': t('API keys studio'),
    'level-campaigns': t('Level campaigns'),
    'first-topup': t('First top-up rewards'),
  }
  return (
    <div className='bg-card mx-auto max-w-2xl divide-y rounded-2xl border px-5 sm:px-7'>
      <div className='space-y-3 py-5'>
        <p className='text-muted-foreground text-sm'>
          {t(
            'Import a built-in plugin manifest or install below. New plugins start disabled. Removing a plugin keeps its data.'
          )}
        </p>
        <Input
          className='hidden'
          ref={input}
          type='file'
          aria-label={t('Import')}
          accept='.json,application/json'
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (!file) return
            setReading(true)
            try {
              const plugin =
                file.size <= 4096 ? importManifest(await file.text()) : null
              if (!plugin || items.some((item) => item.id === plugin.id)) {
                setInvalid(true)
                return
              }
              save([...items, { ...plugin, enabled: false }])
            } catch {
              setInvalid(true)
            } finally {
              setReading(false)
            }
          }}
        />
        <Button
          disabled={busy}
          variant='outline'
          onClick={() => input.current?.click()}
        >
          {t('Import')} JSON
        </Button>
        {invalid && (
          <p role='alert' className='text-destructive text-sm'>
            {t(
              'Invalid or already installed plugin. Use a version 1 JSON manifest up to 4 KiB.'
            )}
          </p>
        )}
      </div>
      {pluginIds.map((id) => {
        const plugin = items.find((item) => item.id === id)
        return (
          <div key={id} className='space-y-2 py-5'>
            {plugin ? (
              <>
                <SettingsSwitchField
                  controlId={`plugin-${id}`}
                  label={names[id]}
                  checked={plugin.enabled}
                  disabled={busy}
                  onCheckedChange={(enabled) =>
                    save(
                      items.map((item) =>
                        item.id === id ? { ...item, enabled } : item
                      )
                    )
                  }
                />
                {plugin.id === 'maintenance-mode' && (
                  <SettingsSwitchField
                    controlId='maintenance-allow-model-calls'
                    label={t('Allow model API calls')}
                    checked={plugin.allow_model_calls === true}
                    disabled={busy}
                    onCheckedChange={(allowed) =>
                      save(
                        items.map((item) =>
                          item.id === 'maintenance-mode'
                            ? { ...item, allow_model_calls: allowed }
                            : item
                        )
                      )
                    }
                  />
                )}
                {!plugin.enabled && (
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={busy}
                    onClick={() => save(items.filter((item) => item.id !== id))}
                  >
                    {t('Uninstall')}
                  </Button>
                )}
              </>
            ) : (
              <div className='flex items-center justify-between'>
                <span className='text-sm font-medium'>{names[id]}</span>
                <Button
                  variant='outline'
                  size='sm'
                  disabled={busy}
                  onClick={() =>
                    save([...items, { id, version: 1, enabled: false }])
                  }
                >
                  {t('Install')}
                </Button>
              </div>
            )}
            {id === 'maintenance-mode' && (
              <p className='text-muted-foreground text-sm'>
                {t(
                  'During maintenance, only administrators can sign in or use the console. New registrations are paused.'
                )}
              </p>
            )}
            {id === 'quota-expiration' && (
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Rules apply to future wallet top-ups. Disabling the plugin keeps existing expiration dates.'
                )}
              </p>
            )}
            {(id === 'subscription-sale' || id === 'group-sale') &&
              plugin?.enabled && (
                <SaleSettings
                  plans={id === 'subscription-sale'}
                  options={options.data?.data}
                  disabled={busy}
                />
              )}
            {(id === 'sharing-review' || id === 'conversation-review') && (
              <>
                <p className='text-muted-foreground text-sm'>
                  {id === 'sharing-review'
                    ? t(
                        'Compare temporary subnet identifiers per API key without storing IP addresses. No automatic blocking.'
                      )
                    : t(
                        'Notify users before enabling. Sensitive conversation text is retained indefinitely. Disabling stops recording and preserves history.'
                      )}
                </p>
                {plugin?.enabled && <ReviewButton kind={id} />}
              </>
            )}
            {id === 'year-review' && plugin && (
              <ReviewSchedule
                key={stop}
                saved={stop}
                disabled={busy}
                save={(value) =>
                  update.mutate(
                    { key: 'YearReviewStopDate', value },
                    {
                      onSuccess: () => {
                        void client.invalidateQueries({
                          queryKey: STATUS_QUERY_KEY,
                        })
                      },
                    }
                  )
                }
              />
            )}
            {id === 'subscription-epay-cny' && (
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Show the exact Epay amount in yuan. Wallet deductions and other payment methods are unchanged.'
                )}
              </p>
            )}
            {id === 'profile-ui' && (
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Use the redesigned profile screen while this plugin is enabled. Turning it off restores the standard profile.'
                )}
              </p>
            )}
            {plugin?.id === 'quota-expiration' && plugin.enabled && (
              <QuotaExpirationSettings disabled={busy} />
            )}
            {plugin?.id === 'purchase-gifts' && plugin.enabled && (
              <PurchaseGiftSettings disabled={busy} />
            )}
            {plugin?.id === 'level-campaigns' && plugin.enabled && (
              <PurchaseGiftSettings
                disabled={busy}
                pluginId='level-campaigns'
              />
            )}
            {plugin?.id === 'first-topup' && plugin.enabled && (
              <PurchaseGiftSettings disabled={busy} pluginId='first-topup' />
            )}
            {id === 'rebate' && (
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Existing enabled rebates continue to accrue and settle when the plugin is off.'
                )}
              </p>
            )}
            {id === 'subscription-enhancer' && (
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Turning this off hides group settings. Existing restrictions still apply.'
                )}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}

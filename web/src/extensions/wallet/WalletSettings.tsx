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
import { Download, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { SettingsSwitchField } from '@/features/system-settings/components/settings-form-layout'
import { useSystemOptions } from '@/features/system-settings/hooks/use-system-options'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { cn } from '@/lib/utils'

import { Horizon } from './Horizon'
import {
  defaultLayout,
  parseLayout,
  readWalletOption,
  walletColors,
  type WalletOption,
} from './layout'

export function WalletSettings() {
  const { t } = useTranslation()
  const options = useSystemOptions()
  const update = useUpdateOption()
  const client = useQueryClient()
  const file = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<WalletOption | null>(null)
  const [importError, setImportError] = useState(false)
  const [reading, setReading] = useState(false)
  const raw = options.data?.data.find(
    (item) => item.key === 'WalletLayout'
  )?.value
  const saved = readWalletOption(raw)
  const current = draft ?? saved ?? { enabled: false, layout: defaultLayout }
  const { layout } = current
  const busy = update.isPending || options.isFetching || reading
  const changed =
    !saved ||
    saved.enabled !== current.enabled ||
    saved.layout.accent !== layout.accent ||
    saved.layout.first !== layout.first

  if (options.isLoading) return <LoadingState />
  if (options.isError) {
    return <ErrorState onRetry={() => void options.refetch()} />
  }

  const themes = [
    { key: 'jade', name: t('Jade') },
    { key: 'slate', name: t('Obsidian') },
    { key: 'indigo', name: t('Indigo') },
  ] as const

  return (
    <div className='bg-card mx-auto w-full max-w-2xl space-y-6 rounded-2xl border p-4 sm:p-7'>
      <SettingsSwitchField
        controlId='wallet-enhanced'
        label={t('Enhanced wallet')}
        description={t(
          'Applies to all users. Turn off to restore the original wallet and keep your settings.'
        )}
        disabled={busy}
        checked={current.enabled}
        onCheckedChange={(enabled) => setDraft({ ...current, enabled })}
      />
      <fieldset className='space-y-3'>
        <legend className='text-sm font-medium'>{t('Theme')}</legend>
        <RadioGroup
          className='grid-cols-1 sm:grid-cols-3'
          aria-label={t('Theme')}
          disabled={busy}
          value={layout.accent}
          onValueChange={(accent) => {
            const selected = themes.find((theme) => theme.key === accent)
            if (selected) {
              setDraft({
                ...current,
                layout: { ...layout, accent: selected.key },
              })
            }
          }}
        >
          {themes.map((theme) => (
            <Label
              key={theme.key}
              className='has-aria-checked:border-foreground cursor-pointer gap-3 rounded-xl border p-2 sm:flex-col sm:items-start'
            >
              <span
                className={cn(
                  'relative h-12 w-28 overflow-hidden rounded-lg bg-linear-to-r sm:h-20 sm:w-full',
                  walletColors[theme.key]
                )}
              >
                <Horizon miniature />
              </span>
              <span className='flex items-center gap-2 p-1'>
                <RadioGroupItem value={theme.key} />
                {theme.name}
              </span>
            </Label>
          ))}
        </RadioGroup>
      </fieldset>
      <fieldset className='space-y-3'>
        <legend className='text-sm font-medium'>{t('Default tab')}</legend>
        <RadioGroup
          className='flex flex-wrap gap-5'
          aria-label={t('Default tab')}
          disabled={busy}
          value={layout.first}
          onValueChange={(first) => {
            if (first === 'funds' || first === 'subscriptions') {
              setDraft({ ...current, layout: { ...layout, first } })
            }
          }}
        >
          <Label>
            <RadioGroupItem value='funds' />
            {t('Add Funds')}
          </Label>
          <Label>
            <RadioGroupItem value='subscriptions' />
            {t('Subscriptions')}
          </Label>
        </RadioGroup>
      </fieldset>
      <div className='flex flex-wrap gap-2 border-t pt-5'>
        <Input
          ref={file}
          type='file'
          accept='.json,application/json'
          aria-label={t('Import layout')}
          className='hidden'
          disabled={busy}
          onChange={async (event) => {
            const selected = event.target.files?.[0]
            event.target.value = ''
            if (!selected) return
            setReading(true)
            try {
              const next =
                selected.size <= 4096
                  ? parseLayout(await selected.text())
                  : null
              setImportError(!next)
              if (next) setDraft({ ...current, layout: next })
            } catch {
              setImportError(true)
            } finally {
              setReading(false)
            }
          }}
        />
        <Button
          variant='outline'
          disabled={busy}
          onClick={() => file.current?.click()}
        >
          <Upload aria-hidden='true' />
          {t('Import layout')}
        </Button>
        <Button
          variant='outline'
          render={
            <a
              download='wallet-layout.json'
              href={`data:application/json;charset=utf-8,${encodeURIComponent(
                JSON.stringify(layout, null, 2)
              )}`}
            />
          }
        >
          <Download aria-hidden='true' />
          {t('Export')} JSON
        </Button>
        <Button
          className='sm:ml-auto'
          disabled={busy || !changed}
          onClick={() =>
            update.mutate(
              { key: 'WalletLayout', value: JSON.stringify(current) },
              {
                onSuccess: () => {
                  setDraft(null)
                  setImportError(false)
                  void client.invalidateQueries({ queryKey: STATUS_QUERY_KEY })
                },
              }
            )
          }
        >
          {t('Save changes')}
        </Button>
      </div>
      {(importError || !saved) && (
        <p role='alert' className='text-destructive text-sm'>
          {t('Invalid wallet layout. Use a version 1 JSON file up to 4 KiB.')}
        </p>
      )}
    </div>
  )
}

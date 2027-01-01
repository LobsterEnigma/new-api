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
import { ArrowDown, ArrowUp, Crown, Plus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SettingsSwitchField } from '@/features/system-settings/components/settings-form-layout'
import { useSystemOptions } from '@/features/system-settings/hooks/use-system-options'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

const key = 'UserLevelPolicy'
const level = z.object({
  name: z.string(),
  recharge: z.number(),
  spend: z.number(),
  either: z.boolean(),
  discount: z.number(),
  groups: z.record(z.string(), z.number()),
})
const policy = z.object({
  enabled: z.boolean(),
  recharge_days: z.number(),
  spend_days: z.number(),
  levels: z.array(level),
})
type Policy = z.infer<typeof policy>
type Tier = z.infer<typeof level>
const empty: Policy = {
  enabled: false,
  recharge_days: 30,
  spend_days: 30,
  levels: [],
}
const rate = (tier: Tier | undefined, group: string) => {
  if (!tier) return 0
  return Object.hasOwn(tier.groups, group) ? tier.groups[group] : tier.discount
}

function Amount({
  label,
  value,
  onChange,
  max = 9999999999.99,
  days = false,
  preview = false,
}: {
  label: string
  value: number
  onChange: (n: number) => void
  max?: number
  days?: boolean
  preview?: boolean
}) {
  return (
    <Label className='grid min-w-0 gap-2 text-sm'>
      {label}
      <Input
        type='number'
        min={0}
        max={max}
        step={days ? 1 : 0.01}
        form={preview ? 'level-preview' : undefined}
        required={!preview}
        value={Number.isNaN(value) ? '' : value}
        onChange={(e) => onChange(e.currentTarget.valueAsNumber)}
      />
    </Label>
  )
}

export function LevelSettings() {
  const options = useSystemOptions()
  if (options.isLoading) return <LoadingState />
  if (options.isError) {
    return <ErrorState onRetry={() => void options.refetch()} />
  }
  const option = (name: string) =>
    options.data?.data?.find((x) => x.key === name)?.value
  const raw = option(key)
  let saved: Policy, groups: Record<string, number>
  try {
    saved = raw ? policy.parse(JSON.parse(raw)) : empty
    groups = z
      .record(z.string(), z.number())
      .parse(JSON.parse(option('GroupRatio') || '{}'))
  } catch {
    return <ErrorState />
  }
  return <LevelEditor key={raw} saved={saved} groups={groups} />
}

function LevelEditor({
  saved,
  groups,
}: {
  saved: Policy
  groups: Record<string, number>
}) {
  const { t, i18n } = useTranslation()
  const initial = {
    ...saved,
    levels: saved.levels.map((l, rowId) => ({ ...l, rowId })),
  }
  const nextId = useRef(saved.levels.length)
  const [cfg, set] = useState(initial)
  const payload = JSON.stringify({
    ...cfg,
    levels: cfg.levels.map(
      ({ name, recharge, spend, either, discount, groups }) => ({
        name,
        recharge,
        spend,
        either,
        discount,
        groups,
      })
    ),
  })
  const [paid, setPaid] = useState(0)
  const [spent, setSpent] = useState(0)
  const mutation = useUpdateOption()
  const client = useQueryClient()
  const tiers = cfg.levels
  const names = Object.keys(groups).filter((g) => g !== 'auto')
  const patch = (index: number, delta: Partial<Tier>) =>
    set({
      ...cfg,
      levels: tiers.map((l, i) => (i === index ? { ...l, ...delta } : l)),
    })
  const move = (from: number, to: number) => {
    const next = [...tiers]
    next.splice(to, 0, ...next.splice(from, 1))
    set({ ...cfg, levels: next })
  }
  const matched = [...tiers].reverse().find((l) => {
    if (!(l.recharge > 0 || l.spend > 0)) return false
    const paidOK = l.recharge > 0 && paid >= l.recharge
    const spentOK = l.spend > 0 && spent >= l.spend
    return l.either
      ? paidOK || spentOK
      : (paidOK || !l.recharge) && (spentOK || !l.spend)
  })
  const invalid = tiers.some(
    (l, i) =>
      !l.name.trim() ||
      l.name !== l.name.trim() ||
      tiers.findIndex((x) => x.name === l.name) !== i ||
      !(l.recharge > 0 || l.spend > 0) ||
      (cfg.enabled && Object.keys(l.groups).some((g) => !names.includes(g)))
  )
  const increases = tiers.some(
    (l, i) =>
      i > 0 &&
      (l.discount < tiers[i - 1].discount ||
        names.some((g) => rate(l, g) < rate(tiers[i - 1], g)))
  )
  let issue: string | null = null
  if (invalid || (cfg.enabled && !tiers.length)) {
    issue = t(
      'Use unique names, valid groups and at least one positive threshold per level.'
    )
  } else if (increases) {
    issue = t('Higher levels must not reduce any discount.')
  }
  const number = (n: number) => formatNumber(n, toIntlLocale(i18n.language))
  const ratioFormat = new Intl.NumberFormat(toIntlLocale(i18n.language), {
    maximumFractionDigits: 8,
  })
  return (
    <form
      className='mx-auto max-w-6xl space-y-5 pb-8'
      onSubmit={(e) => {
        e.preventDefault()
        if (issue || mutation.isPending) return
        mutation.mutate(
          { key, value: payload },
          {
            onSuccess: () => {
              void client.invalidateQueries({ queryKey: ['pricing'] })
              void client.invalidateQueries({ queryKey: ['user-groups'] })
            },
          }
        )
      }}
    >
      <fieldset className='space-y-5' disabled={mutation.isPending}>
        <div className='bg-card rounded-2xl border p-5'>
          <SettingsSwitchField
            label={t('User levels')}
            controlId='user-levels-enabled'
            checked={cfg.enabled}
            onCheckedChange={(enabled) => set({ ...cfg, enabled })}
            description={t(
              'The highest qualifying level applies. Rolling totals can fall. Changes may take 30 seconds.'
            )}
          />
          <div className='mt-5 grid gap-4 sm:grid-cols-2'>
            <Amount
              days
              max={3650}
              label={t('Top-up window (days)')}
              value={cfg.recharge_days}
              onChange={(recharge_days) => set({ ...cfg, recharge_days })}
            />
            <Amount
              days
              max={3650}
              label={t('Spend window (days)')}
              value={cfg.spend_days}
              onChange={(spend_days) => set({ ...cfg, spend_days })}
            />
          </div>
          <p className='text-muted-foreground mt-3 text-xs leading-relaxed'>
            {t(
              'Zero days counts all retained history. Enter credited top-ups and net model spend in base wallet units (USD). Zero skips a threshold. Keep usage logs enabled.'
            )}
          </p>
        </div>
        <div className='grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]'>
          <div className='space-y-4'>
            {tiers.map((l, i) => (
              <section
                key={l.rowId}
                className='bg-card space-y-4 rounded-2xl border p-5'
              >
                <div className='flex items-center gap-2'>
                  <span className='rounded-lg bg-amber-500/10 px-2 py-1 font-mono text-sm font-bold text-amber-700 dark:text-amber-300'>
                    Lv.{i + 1}
                  </span>
                  <Input
                    aria-label={t('Name')}
                    value={l.name}
                    maxLength={40}
                    required
                    onChange={(e) => patch(i, { name: e.target.value })}
                  />
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t('Move up')}
                    disabled={!i}
                    onClick={() => move(i, i - 1)}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t('Move down')}
                    disabled={i === tiers.length - 1}
                    onClick={() => move(i, i + 1)}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t('Remove')}
                    onClick={() =>
                      set({ ...cfg, levels: tiers.filter((_, j) => j !== i) })
                    }
                  >
                    <Trash2 />
                  </Button>
                </div>
                <div className='grid gap-3 sm:grid-cols-2'>
                  <Amount
                    label={t('Credited top-ups')}
                    value={l.recharge}
                    onChange={(recharge) => patch(i, { recharge })}
                  />
                  <Amount
                    label={t('Net spend')}
                    value={l.spend}
                    onChange={(spend) => patch(i, { spend })}
                  />
                </div>
                <SettingsSwitchField
                  controlId={`level-mode-${i}`}
                  label={
                    l.either
                      ? t('Meet either threshold')
                      : t('Meet all thresholds')
                  }
                  checked={l.either}
                  onCheckedChange={(either) => patch(i, { either })}
                />
                <div className='space-y-3 border-t pt-4'>
                  <Amount
                    label={t('All groups · discount (%)')}
                    max={99.99}
                    value={l.discount}
                    onChange={(discount) => patch(i, { discount })}
                  />
                  <p className='text-muted-foreground text-xs leading-relaxed'>
                    {t(
                      '10 means 10% off the current price. A group override replaces the default. Set the default to 0 to discount selected groups only.'
                    )}
                  </p>
                  {Object.entries(l.groups).map(([group, off]) => (
                    <div key={group} className='flex items-end gap-2'>
                      <div className='flex-1'>
                        <Amount
                          label={`${group} (%)`}
                          max={99.99}
                          value={off}
                          onChange={(value) =>
                            patch(i, {
                              groups: { ...l.groups, [group]: value },
                            })
                          }
                        />
                      </div>
                      <Button
                        type='button'
                        variant='ghost'
                        onClick={() => {
                          const next = { ...l.groups }
                          delete next[group]
                          patch(i, { groups: next })
                        }}
                      >
                        {t('Remove')}
                      </Button>
                    </div>
                  ))}
                  <Combobox
                    value=''
                    aria-label={t('Add group')}
                    placeholder={t('Add group')}
                    options={names
                      .filter((g) => !Object.hasOwn(l.groups, g))
                      .map((value) => ({ label: value, value }))}
                    onValueChange={(g) => {
                      if (g) {
                        patch(i, { groups: { ...l.groups, [g]: l.discount } })
                      }
                    }}
                  />
                </div>
              </section>
            ))}
            <Button
              type='button'
              className='w-full rounded-xl border-dashed'
              variant='outline'
              disabled={tiers.length >= 30}
              onClick={() =>
                set({
                  ...cfg,
                  levels: [
                    ...tiers,
                    {
                      rowId: nextId.current++,
                      name: `VIP ${tiers.length + 1}`,
                      recharge: 0,
                      spend: 0,
                      either: false,
                      discount: tiers.at(-1)?.discount ?? 0,
                      groups: { ...tiers.at(-1)?.groups },
                    },
                  ],
                })
              }
            >
              <Plus />
              {t('Add level')}
            </Button>
          </div>
          <aside className='bg-card space-y-4 rounded-2xl border p-5 xl:sticky xl:top-0'>
            <h3 className='flex items-center gap-2 font-semibold'>
              <Crown className='size-5 text-amber-500' />
              {t('Preview')}
            </h3>
            <Amount
              label={t('Credited top-ups')}
              value={paid}
              preview
              onChange={setPaid}
            />
            <Amount
              label={t('Net spend')}
              value={spent}
              preview
              onChange={setSpent}
            />
            <div className='rounded-xl bg-[#211d36] p-4 text-[#ffdfae]'>
              <div className='mb-3 text-xl font-semibold break-all'>
                {matched?.name || t('Standard rate')}
              </div>
              <p className='mb-2 text-xs text-white/75'>
                {t('Base rates before personal offers and sales')}
              </p>
              <div className='max-h-48 space-y-1 overflow-auto'>
                {names.map((g) => (
                  <div
                    key={g}
                    className='flex flex-wrap justify-between gap-2 text-sm tabular-nums'
                  >
                    <span className='break-all'>{g}</span>
                    <span>
                      {ratioFormat.format(groups[g])} ×{' '}
                      {number(100 - rate(matched, g))}% →{' '}
                      {ratioFormat.format(
                        groups[g] * (1 - rate(matched, g) / 100)
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
      </fieldset>
      <div className='bg-card sticky bottom-0 flex flex-wrap items-center justify-end gap-2 rounded-xl border p-3 shadow-sm'>
        {issue && (
          <p role='alert' className='text-destructive mr-auto text-sm'>
            {issue}
          </p>
        )}
        <Button
          type='button'
          variant='outline'
          disabled={mutation.isPending}
          onClick={() => set(initial)}
        >
          {t('Reset')}
        </Button>
        <Button
          type='submit'
          disabled={
            !!issue || mutation.isPending || payload === JSON.stringify(saved)
          }
        >
          {t('Save changes')}
        </Button>
      </div>
    </form>
  )
}

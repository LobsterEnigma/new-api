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
import { z } from 'zod'

export const campaignKinds = ['draw', 'gift', 'rebate'] as const
const regularPluginIds = [
  ...campaignKinds,
  'subscription-enhancer',
  'sharing-review',
  'conversation-review',
  'topup-history',
  'quota-expiration',
  'purchase-gifts',
  'profile-ui',
  'subscription-epay-cny',
  'subscription-sale',
  'group-sale',
  'year-review',
  'reading-overview',
  'usage-ui',
  'api-keys-ui',
  'level-campaigns',
  'first-topup',
] as const
export const pluginIds = [...regularPluginIds, 'maintenance-mode'] as const

// Keep reading saved manifests from older releases after retiring these UI plugins.
const storedRegularPluginIds = [
  ...regularPluginIds,
  'marketplace-ui',
  'overview-ui',
] as const
export type PluginId = (typeof pluginIds)[number]

export function activePlugins(value: unknown) {
  return Array.isArray(value)
    ? pluginIds.filter((id) => value.includes(id))
    : []
}

const manifest = z
  .object({ id: z.enum(pluginIds), version: z.literal(1) })
  .strict()
const registry = z
  .array(
    z.discriminatedUnion('id', [
      manifest.extend({
        id: z.enum(storedRegularPluginIds),
        enabled: z.boolean(),
      }),
      manifest.extend({
        id: z.literal('maintenance-mode'),
        enabled: z.boolean(),
        allow_model_calls: z.boolean().optional(),
      }),
    ])
  )
  .max(storedRegularPluginIds.length + 1)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length
  )
export type Registry = z.infer<typeof registry>

export function readRegistry(raw?: string): Registry | null {
  if (!raw) return []
  try {
    return registry.parse(JSON.parse(raw))
  } catch {
    return null
  }
}
export function importManifest(raw: string) {
  if (raw.length > 4096) return null
  try {
    return manifest.parse(JSON.parse(raw))
  } catch {
    return null
  }
}

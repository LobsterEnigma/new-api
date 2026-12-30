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

const layoutSchema = z
  .object({
    version: z.literal(1),
    accent: z.enum(['jade', 'indigo', 'slate']),
    first: z.enum(['funds', 'subscriptions']),
  })
  .strict()

export type WalletLayout = z.infer<typeof layoutSchema>
export const defaultLayout: WalletLayout = {
  version: 1,
  accent: 'jade',
  first: 'funds',
}

export function parseLayout(value: unknown): WalletLayout | null {
  if (typeof value === 'string' && value.length > 4096) return null
  try {
    const result = layoutSchema.safeParse(
      typeof value === 'string' ? JSON.parse(value) : value
    )
    return result.success ? result.data : null
  } catch {
    return null
  }
}

const walletOptionSchema = z
  .object({ enabled: z.boolean(), layout: layoutSchema })
  .strict()
export type WalletOption = z.infer<typeof walletOptionSchema>

export function readWalletOption(value?: string): WalletOption | null {
  if (!value) return { enabled: false, layout: defaultLayout }
  if (value.length > 4096) return null
  try {
    const result = walletOptionSchema.safeParse(JSON.parse(value))
    return result.success ? result.data : null
  } catch {
    return null
  }
}

export const walletColors = {
  jade: 'from-[#101f20] via-[#122f2d] to-[#203832] text-[#112725]',
  indigo: 'from-[#141932] via-[#202646] to-[#323954] text-[#171c35]',
  slate: 'from-[#141416] via-[#242427] to-[#343334] text-[#19191b]',
}

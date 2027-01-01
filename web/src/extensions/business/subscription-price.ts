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
import type { PlanRecord } from '@/features/subscriptions/types'
import { formatUSDPrice } from '@/lib/currency'

// Epay quotes are already rounded by the checkout service. Wallet display
// currencies and exchange rates do not apply to this fixed CNY amount.
export function formatSubscriptionPrice(
  record: PlanRecord,
  epayAvailable = true
) {
  if (epayAvailable && record.epay_cny) return `¥${record.epay_cny}`
  return formatUSDPrice(record.plan.price_amount)
}

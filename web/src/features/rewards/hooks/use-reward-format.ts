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
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatQuotaWithCurrency, getCurrencyLabel } from '@/lib/currency'
import { formatNumber, quotaUnitsToDollars } from '@/lib/format'

import { walletAmountInput } from '../lib/campaign'

export function useRewardFormat() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  // Keep adjacent quota units distinguishable even at small exchange rates.
  const unit = quotaUnitsToDollars(1)
  const digits = Math.max(8, Math.ceil(-Math.log10(unit)) + 2)
  return {
    count: (value: number) => formatNumber(value, locale),
    wallet: (value: number) => {
      // Intl supports at most 100 fraction digits; extreme units need exact text.
      if (digits > 100 || !Number.isFinite(unit)) {
        return `${getCurrencyLabel()} ${value === 0 ? '0' : walletAmountInput(value)}`
      }
      return formatQuotaWithCurrency(value, {
        locale,
        digitsLarge: digits,
        digitsSmall: digits,
        abbreviate: false,
      })
    },
    quota: (value: number) =>
      t('{{amount}} quota units', { amount: formatNumber(value, locale) }),
    percent: (bps: number) => `${formatNumber(bps / 100, locale)}%`,
  }
}

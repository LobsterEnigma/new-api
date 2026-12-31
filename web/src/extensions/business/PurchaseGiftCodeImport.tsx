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
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { z } from 'zod'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Textarea } from '@/components/ui/textarea'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import {
  importPurchaseGiftCodes,
  parsePurchaseGiftCodeInput,
  purchaseGiftCodeForm,
  purchaseGiftQueryKey,
} from './purchase-gift-admin'

type Props = {
  campaignID: number
  disabled: boolean
  onClose: () => void
}

export function PurchaseGiftCodeImport(props: Props) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const form = useForm<z.infer<typeof purchaseGiftCodeForm>>({
    resolver: zodResolver(purchaseGiftCodeForm),
    defaultValues: { codes: '' },
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.onClose()
      }}
      title={t('Import gift codes')}
      description={t(
        'Paste one code per line. Imported codes are hidden from administrators.'
      )}
      showCloseButton={!busy}
    >
      <Form {...form}>
        <form
          className='space-y-4'
          onSubmit={form.handleSubmit(async (value) => {
            setBusy(true)
            try {
              const result = await importPurchaseGiftCodes(
                props.campaignID,
                parsePurchaseGiftCodeInput(value.codes)
              )
              form.reset()
              void queryClient.invalidateQueries({
                queryKey: purchaseGiftQueryKey,
              })
              toast.success(
                t('Codes added: {{countLabel}}', {
                  countLabel: formatNumber(result.added, locale),
                })
              )
              props.onClose()
            } catch {
              form.setError('codes', {
                message: 'Could not import the gift codes.',
              })
            } finally {
              setBusy(false)
            }
          })}
          noValidate
        >
          <FormField
            control={form.control}
            name='codes'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Gift codes')}</FormLabel>
                <FormControl>
                  <Textarea
                    {...field}
                    rows={8}
                    autoComplete='off'
                    spellCheck={false}
                    disabled={props.disabled || busy}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <div className='flex flex-wrap justify-end gap-2'>
            <Button
              type='button'
              variant='outline'
              onClick={props.onClose}
              disabled={busy}
            >
              {t('Cancel')}
            </Button>
            <Button type='submit' disabled={props.disabled || busy}>
              {t('Import')}
            </Button>
          </div>
        </form>
      </Form>
    </Dialog>
  )
}

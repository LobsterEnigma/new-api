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
import { BookOpen, Info, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  PopoverTitle,
  PopoverDescription,
} from '@/components/ui/popover'
import { usageValues } from '@/features/dashboard/lib/stats'
import type { QuotaDataItem } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import dusk from './reading-dusk.webp'
import { YearReview } from './YearReview'

type Props = {
  rows?: QuotaDataItem[]
  now: number
  failed: boolean
}

export function ReadingOverview({ rows, now, failed }: Props) {
  const { t, i18n } = useTranslation()
  const [selection, setSelection] = useState(0)
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const number = (n: number) => formatNumber(n, locale)
  const offset = 8 * 3600
  const midnight = Math.floor((now + offset) / 86400) * 86400 - offset
  const tokens =
    rows?.reduce(
      (sum, row) =>
        row.created_at >= midnight && row.created_at <= now
          ? sum + usageValues(row).tokens
          : sum,
      0
    ) ?? 0
  const plays = [
    { name: t('Hamlet'), words: 30000 },
    { name: t('Macbeth'), words: 17000 },
    { name: t('Romeo and Juliet'), words: 24000 },
  ]
  const book = plays[selection]
  const words = tokens * 0.75
  const copies = words / book.words
  const comparison = () => {
    if (failed) return t('Loading failed')
    if (!rows) return t('Loading...')
    if (!tokens) return t('Your first page of the day is waiting.')
    if (words < 250) {
      return t('A little bite of about {{words}} English words.', {
        words: number(Math.round(words)),
      })
    }
    if (words < 3000) {
      return t('About {{pages}} pages of a book.', {
        pages: number(words / 250),
      })
    }
    if (copies < 1) {
      return t('About {{percent}}% of {{book}}.', {
        percent: number(Math.floor(copies * 100)),
        book: book.name,
      })
    }
    return t('Enough to read {{book}} about {{times}} times.', {
      book: book.name,
      times: number(copies),
    })
  }
  return (
    <section className='relative isolate flex min-h-[23rem] flex-col justify-center overflow-hidden rounded-[1.6rem] bg-[#151529] px-6 pt-7 pb-40 text-[#fff6e6] shadow-sm sm:min-h-[19rem] sm:px-10 sm:py-10 lg:min-h-[21rem] lg:px-12'>
      <img
        alt=''
        src={dusk}
        className='pointer-events-none absolute inset-x-0 bottom-0 -z-20 h-[13.5rem] w-full object-cover object-[96%_center] sm:inset-0 sm:h-full sm:object-[80%_bottom]'
      />
      <div className='absolute inset-0 -z-10 bg-[linear-gradient(to_bottom,#161529_37%,transparent_70%)] sm:bg-[linear-gradient(90deg,#131427dc_0%,#16152a70_40%,transparent_67%)]' />
      <div className='flex items-center gap-2 text-sm font-medium tracking-wide text-[#ffe7bd]'>
        <BookOpen className='size-4' aria-hidden />
        {t('Today’s tokens')}
        <Popover>
          <PopoverTrigger
            render={
              <Button
                size='icon-sm'
                variant='ghost'
                aria-label={t('How is this estimated?')}
                className='rounded-full hover:bg-white/10 hover:text-white'
              />
            }
          >
            <Info className='size-4' />
          </PopoverTrigger>
          <PopoverContent
            align='start'
            className='max-w-[calc(100vw-2rem)] p-4'
          >
            <PopoverTitle>{t('How is this estimated?')}</PopoverTitle>
            <PopoverDescription>
              {t(
                'From midnight UTC+8. We estimate 750 English words per 1,000 tokens and 250 words per page. Editions and tokenizers vary.'
              )}
            </PopoverDescription>
            <dl>
              {plays.map((p) => (
                <div className='flex justify-between gap-2' key={p.name}>
                  <dt>{p.name}</dt>
                  <dd>{number(p.words)}</dd>
                </div>
              ))}
            </dl>
          </PopoverContent>
        </Popover>
      </div>
      <div className='my-3 font-serif text-[clamp(2.45rem,6vw,5rem)] leading-none tracking-[-0.04em] [overflow-wrap:anywhere] text-[#ffdfaf] sm:max-w-[58%]'>
        {failed || !rows ? '—' : number(tokens)}
      </div>
      <div
        aria-live='polite'
        className='text-base leading-relaxed font-medium text-white sm:max-w-[54%] sm:text-lg'
      >
        {comparison()}
      </div>
      <div className='mt-5 flex flex-wrap items-center gap-2'>
        {words >= 3000 && !failed && (
          <Button
            variant='ghost'
            size='sm'
            className='rounded-full border border-white/25 bg-[#151529]/50 px-4 text-white hover:bg-white/15 hover:text-white'
            onClick={() => setSelection((selection + 1) % plays.length)}
          >
            <RefreshCw className='size-3.5' aria-hidden />
            {t('Switch book')}
          </Button>
        )}
        <YearReview compact />
      </div>
    </section>
  )
}

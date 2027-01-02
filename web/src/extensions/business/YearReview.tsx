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
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Music2, Pause, RotateCcw } from 'lucide-react'
import { useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  type CarouselApi,
} from '@/components/ui/carousel'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { useStatus } from '@/hooks/use-status'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { activePlugins } from './registry'
import { animateLake } from './review-lake'
import night from './year-night.webp'

type Review = {
  year: number
  tokens: number
  requests: number
  monthly: number[]
  active_days: number
  streak: number
  model_count: number
  favorites: { name: string; requests: number; tokens: number }[]
}

function ReviewSoundtrack() {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const { t } = useTranslation()
  useEffect(() => {
    const player = audio.current
    if (!player) return
    player.volume = 0.4
    // A browser may require a second gesture after the report request.
    void player.play().catch(() => {})
    return () => {
      player.pause()
    }
  }, [])
  const label = playing ? t('Pause music') : t('Play music')
  return (
    <div className='absolute top-2 left-2 z-10'>
      <audio
        ref={audio}
        src='/year-review-dawn.mp3'
        loop
        onPlaying={() => {
          setPlaying(true)
          setFailed(false)
        }}
        onPause={() => setPlaying(false)}
        onError={() => setFailed(true)}
      />
      <Button
        size='icon-sm'
        variant='ghost'
        aria-label={label}
        title={`${label} · Where the Year Meets Dawn`}
        className='rounded-full border border-white/25 bg-white/10 text-[#ffe4be] hover:bg-white/20 hover:text-white'
        onClick={() => {
          const player = audio.current
          if (!player) return
          if (!player.paused) {
            player.pause()
            return
          }
          void player.play().catch(() => setFailed(true))
        }}
      >
        {playing ? <Pause /> : <Music2 />}
      </Button>
      {failed && (
        <span
          role='status'
          className='ml-2 rounded bg-slate-950 px-2 py-1 text-xs'
        >
          {t('Audio playback failed')}
        </span>
      )}
    </div>
  )
}

export function YearReview({ compact = false }: { compact?: boolean }) {
  const { status } = useStatus()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const stop = Number(status?.year_review_stop ?? 0) * 1000
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!stop || now >= stop) return
    const check = () => {
      const current = Date.now()
      setNow(current)
      if (current >= stop) setOpen(false)
    }
    const timer = window.setTimeout(
      check,
      Math.min(2147483647, Math.max(0, stop - Date.now()))
    )
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [stop, now])
  if (
    (stop > 0 && now >= stop) ||
    !activePlugins(status?.business_plugins).includes('year-review')
  ) {
    return null
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {compact ? (
        <DialogTrigger
          render={
            <Button
              size='sm'
              variant='ghost'
              className='rounded-full bg-[#ffdfaf] px-4 text-[#241936] hover:bg-[#fff0d6] hover:text-[#241936]'
            />
          }
        >
          2026 · {t('Year in review')} <ArrowRight aria-hidden />
        </DialogTrigger>
      ) : (
        <DialogTrigger
          render={
            <Button
              className='group relative mb-3 h-auto w-full justify-start gap-4 overflow-hidden rounded-2xl bg-[#101b35] px-5 py-5 text-left text-white hover:bg-[#101b35] sm:px-8 sm:py-6'
              style={{
                backgroundImage: `linear-gradient(90deg,#091328 0%,#101d38e0 31%,transparent 78%),url(${night})`,
                backgroundPosition: 'center 68%',
                backgroundSize: 'cover',
              }}
            />
          }
        >
          <span className='font-serif text-4xl font-normal tracking-tighter text-[#ffe5c4] sm:text-5xl'>
            2026
          </span>
          <span className='text-base tracking-wide whitespace-normal sm:text-lg'>
            <span className='block text-[10px] font-semibold tracking-[.2em] text-[#ffe5c4]'>
              KING API
            </span>
            {t('Year in review')}
          </span>
          <span className='ms-auto rounded-full border border-white/50 bg-slate-950/30 p-2 motion-safe:transition-transform motion-safe:group-hover:translate-x-1'>
            <ArrowRight aria-hidden />
          </span>
        </DialogTrigger>
      )}
      <DialogContent className='block w-[calc(100%-1.5rem)] overflow-x-hidden rounded-3xl border-0 bg-[#081127] p-0 text-white sm:max-w-[44rem]'>
        <DialogTitle className='sr-only'>
          2026 · {t('Year in review')}
        </DialogTitle>
        {open && <ReviewReader />}
      </DialogContent>
    </Dialog>
  )
}

function ReviewReader() {
  const userId = useAuthStore((s) => s.auth.user?.id)
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['year-review', 2026, userId],
    queryFn: async ({ signal }) =>
      requireServerSuccess(
        (
          await api.get<{ success: boolean; data: Review }>(
            '/api/data/self/year-review',
            { signal }
          )
        ).data
      ).data,
    retry: false,
    staleTime: 300000,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  if (query.isPending) {
    return (
      <div className='grid min-h-80 place-items-center'>
        <LoadingState inline />
      </div>
    )
  }
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />
  if (!query.data.requests) {
    return (
      <div
        className='min-h-96 bg-cover bg-center px-8 pt-24 text-center text-lg'
        style={{ backgroundImage: `url(${night})` }}
      >
        {t('No usage was recorded in 2026.')}
      </div>
    )
  }
  return <Story report={query.data} />
}

function ReviewLandscape({
  phase,
  reduced,
}: {
  phase: number
  reduced: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef<ReturnType<typeof animateLake>>(undefined)
  useEffect(() => {
    if (!canvas.current) return
    const lake = animateLake(canvas.current, 0, reduced)
    scene.current = lake
    return () => lake?.stop()
  }, [reduced])
  useEffect(() => scene.current?.move(phase), [phase, reduced])
  return (
    <canvas
      ref={canvas}
      aria-hidden='true'
      className='pointer-events-none absolute inset-0 -z-10 size-full bg-cover bg-[65%_center]'
      style={{ backgroundImage: `url(${night})` }}
    />
  )
}

function Story({ report: r }: { report: Review }) {
  const { t, i18n } = useTranslation()
  const [slider, setSlider] = useState<CarouselApi>()
  const [index, setIndex] = useState(0)
  const reduced = useReducedMotion()
  useEffect(() => {
    if (!slider) return
    const update = () => setIndex(slider.selectedScrollSnap())
    slider.on('select', update)
    return () => {
      slider.off('select', update)
    }
  }, [slider])
  const locale = toIntlLocale(i18n.language)
  const number = (n: number) => formatNumber(n, locale)
  const peak = Math.max(...r.monthly)
  const peakIndex = r.monthly.indexOf(peak)
  const [selectedMonth, setSelectedMonth] = useState(peakIndex)
  const month = new Intl.DateTimeFormat(locale, { month: 'long' }).format(
    new Date(r.year, selectedMonth, 1)
  )
  const favorite = r.favorites[0]
  const pagesMonthlyIndex = favorite ? 2 : 1
  const heading =
    'mt-4 font-serif text-[clamp(2rem,8vw,4.75rem)] leading-tight tracking-tight text-[#ffe4be]'
  const pages = [
    <div key='total'>
      <p>{t('Total tokens')}</p>
      <p
        className={heading}
        style={{
          fontSize: `min(${Math.min(12, 134 / number(r.tokens).length)}vw,${Math.min(5.6, 68 / number(r.tokens).length)}rem)`,
        }}
      >
        {number(r.tokens)}
      </p>
      <div className='mt-6 flex justify-center gap-7 sm:gap-14'>
        {[
          [t('Requests'), number(r.requests)],
          [t('Models'), number(r.model_count)],
          [t('Active days'), number(r.active_days)],
        ].map(([label, value]) => (
          <div key={label}>
            <p className='text-lg font-medium sm:text-2xl'>{value}</p>
            <p className='mt-1 text-xs text-blue-100'>{label}</p>
          </div>
        ))}
      </div>
    </div>,
    favorite && (
      <div key='favorite'>
        <p>{t('Your favorite model')}</p>
        <h3 className='mx-auto my-4 max-w-lg text-2xl font-medium tracking-tight [overflow-wrap:anywhere] text-[#ffe4be] sm:text-4xl'>
          {favorite.name}
        </h3>
        <ol className='mx-auto max-w-sm space-y-2 text-left text-sm'>
          {r.favorites.map((m, i) => (
            <li
              key={m.name}
              className='flex items-baseline gap-3 border-b border-white/15 pb-2'
            >
              <span className='font-serif text-[#ffe4be] italic'>0{i + 1}</span>
              <span className='min-w-0 flex-1 truncate' title={m.name}>
                {m.name}
              </span>
              <span className='tabular-nums'>
                {number(m.requests)} {t('Requests')}
              </span>
            </li>
          ))}
        </ol>
      </div>
    ),
    peak > 0 && (
      <div key='months'>
        <p>
          {r.monthly[selectedMonth] === peak
            ? t('Peak month by tokens')
            : t('Monthly tokens')}
        </p>
        <p
          aria-live='polite'
          className='mt-2 text-xl text-[#ffe4be] sm:text-3xl'
        >
          {month} · {number(r.monthly[selectedMonth])}
        </p>
        <div className='mx-auto mt-6 flex max-w-md justify-between'>
          {r.monthly.map((v, i) => (
            <button
              key={new Date(r.year, i, 1).getTime()}
              type='button'
              tabIndex={index === pagesMonthlyIndex ? 0 : -1}
              onClick={() => setSelectedMonth(i)}
              aria-pressed={selectedMonth === i}
              className='flex flex-1 cursor-pointer flex-col items-center justify-end gap-2 rounded text-xs hover:bg-white/10 aria-pressed:text-[#ffe4be]'
              title={number(v)}
              aria-label={`${i + 1} · ${number(v)} ${t('Tokens')}`}
            >
              <div
                className='w-2 rounded-full sm:w-3'
                style={{
                  height: Math.max(2, (88 * v) / peak),
                  background: i === selectedMonth ? '#ffdfae' : '#acc9ee',
                  opacity: v || selectedMonth === i ? 1 : 0.35,
                }}
              />
              {i + 1}
            </button>
          ))}
        </div>
      </div>
    ),
    <div key='days'>
      <p>{t('Longest streak')}</p>
      <p className={heading}>
        {t('{{days}} days in a row', { days: number(r.streak) })}
      </p>
      <p className='mx-auto mt-5 max-w-sm text-sm leading-relaxed text-blue-50'>
        {t('Thank you for spending 2026 with us.')}
      </p>
    </div>,
  ].filter((page) => !!page)
  const last = index === pages.length - 1
  return (
    <Carousel
      className='isolate flex min-h-[min(44rem,90dvh)] flex-col overflow-hidden'
      setApi={setSlider}
      opts={{ duration: reduced ? 0 : 26 }}
    >
      <ReviewSoundtrack />
      <ReviewLandscape
        phase={(3 * index) / (pages.length - 1)}
        reduced={!!reduced}
      />
      <div className='flex items-center justify-center gap-3 px-10 pt-8 text-xs tracking-[.16em] text-[#ffe4be]'>
        <span className='font-semibold tracking-[.14em]'>KING API</span>
        <span className='border-s border-current/40 ps-3'>
          2026 · {t('Year in review')}
        </span>
      </div>
      <div className='mx-auto mt-5 mb-9 flex gap-2' aria-live='polite'>
        {pages.map((page, i) => (
          <span
            key={page.key}
            className={
              i === index ? 'h-0.5 w-10 bg-[#ffe4be]' : 'h-0.5 w-10 bg-white/25'
            }
          />
        ))}
      </div>
      <CarouselContent className='ml-0'>
        {pages.map((page, i) => (
          <CarouselItem
            key={page.key}
            aria-hidden={i !== index}
            className='px-5 text-center sm:px-10'
          >
            {page}
          </CarouselItem>
        ))}
      </CarouselContent>
      <div className='mt-auto flex items-center justify-between gap-3 bg-gradient-to-t from-[#050c1c] via-[#050c1c]/20 to-transparent px-5 pt-36 pb-5 sm:px-8'>
        <Button
          size='icon'
          variant='ghost'
          className='rounded-full border border-white/40'
          disabled={!index}
          aria-label={t('Previous')}
          onClick={() => slider?.scrollPrev()}
        >
          <ArrowLeft />
        </Button>
        <p className='max-w-xs text-center text-xs text-blue-100'>
          {t('Based on saved usage statistics · UTC+8')}
        </p>
        <Button
          size='icon'
          variant='secondary'
          className='rounded-full bg-[#ffe4be] text-slate-950 hover:bg-white'
          aria-label={last ? t('Replay') : t('Next')}
          onClick={() => (last ? slider?.scrollTo(0) : slider?.scrollNext())}
        >
          {last ? <RotateCcw /> : <ArrowRight />}
        </Button>
      </div>
    </Carousel>
  )
}

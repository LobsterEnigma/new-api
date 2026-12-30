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
import { memo, useId } from 'react'

// Each layer interpolates two contours to form the engraved ridgelines.
const ridges = [
  [210, 121, 210, 129, 173, 123, 68, 122],
  [260, 173, 117, 172, 110, 155, 202, 140],
  [260, 165, 268, 195, 220, 138, 93, 123],
  [246, 287, 174, 234, 197, 203, 182, 140],
]

export const Horizon = memo(function Horizon({
  miniature = false,
}: {
  miniature?: boolean
}) {
  const id = useId()
  return (
    <svg
      aria-hidden='true'
      viewBox='0 0 680 260'
      preserveAspectRatio='xMaxYMid slice'
      className={
        miniature
          ? 'absolute inset-0 size-full'
          : 'pointer-events-none absolute inset-y-0 -right-32 -z-10 h-full w-full max-w-[680px] translate-y-4 mask-l-from-45% mask-l-to-90% opacity-75 sm:right-0 sm:translate-y-0 sm:opacity-80 lg:opacity-100'
      }
    >
      <defs>
        <linearGradient id={`${id}-gold`} x2='1' y2='.4'>
          <stop stopColor='#aa804b' />
          <stop offset='.44' stopColor='#ffe6af' />
          <stop offset='.74' stopColor='#b68b4f' />
          <stop offset='1' stopColor='#ffe9bf' />
        </linearGradient>
        <radialGradient id={`${id}-glow`}>
          <stop stopColor='#ffda8b' stopOpacity='.25' />
          <stop offset='1' stopColor='#ffce86' stopOpacity='0' />
        </radialGradient>
      </defs>
      <circle cx='418' cy='86' r='164' fill={`url(#${id}-glow)`} />
      <g fill='none' stroke='#f5d49d' strokeWidth='.6'>
        <circle cx='418' cy='86' r='76' opacity='.35' />
        <circle cx='418' cy='86' r='121' opacity='.22' />
        <circle cx='418' cy='86' r='126' opacity='.18' />
      </g>
      <circle cx='418' cy='86' r='35' fill={`url(#${id}-gold)`} />
      {ridges.map((ridge, layer) => {
        const paths = Array.from({ length: 34 }, (_, i) => {
          const y = ridge.map(
            (height, j) => height + i * (2.8 + 1.8 * Math.sin(j * 2 + layer))
          )
          return `M0 ${y[0]} C170 ${y[1]} 215 ${y[2]} 340 ${y[3]} S480 ${
            y[4]
          } 536 ${y[5]} S650 ${y[6]} 730 ${y[7]}`
        })
        return (
          <g key={paths[0]}>
            <path d={`${paths[0]} V340 H0Z`} fill='currentColor' />
            <path
              d={paths.join(' ')}
              fill='none'
              stroke={`url(#${id}-gold)`}
              strokeWidth='.65'
              opacity={0.32 + layer * 0.12}
            />
            <path d={paths[0]} stroke='#ffdfaa' opacity='.8' fill='none' />
          </g>
        )
      })}
    </svg>
  )
})

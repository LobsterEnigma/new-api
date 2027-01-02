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

// Each row is one stop along the same sunset, from gold to moonlit blue.
const phases = [
  [
    0x101f3b, 0x345477, 0xffb973, 0xffdf9c, 0xc6856a, 0x754d59, 0x382e45,
    0x161e35,
  ],
  [
    0x151a38, 0x51446c, 0xff765c, 0xffbd88, 0xbf6061, 0x743e59, 0x422847,
    0x191931,
  ],
  [
    0x0c1031, 0x34356c, 0xb970a4, 0xf9acca, 0x734e83, 0x473b71, 0x282851,
    0x101631,
  ],
  [
    0x030b20, 0x112e58, 0x6196bd, 0xbdedff, 0x31558a, 0x1a3861, 0x102544,
    0x07152e,
  ],
]
const mix = (a: number, b: number, t: number) => a + (b - a) * t
function palette(at: number) {
  const i = Math.min(2, Math.floor(at))
  return phases[i].map((a, j) => {
    const b = phases[i + 1][j]
    const channel = (shift: number) =>
      Math.round(mix((a >> shift) & 255, (b >> shift) & 255, at - i))
    return `rgb(${channel(16)} ${channel(8)} ${channel(0)})`
  })
}

// Stable positions keep the shoreline, tree line and stars still during a swipe.
function noise(i: number) {
  const v = Math.sin(i * 127.1 + 3.7) * 43758.5453
  return v - Math.floor(v)
}

function ridge(layer: number, w: number, h: number) {
  const path = new Path2D()
  path.moveTo(0, h)
  const center = [0.58, 0.48, 0.55, 0.47][layer]
  for (let i = 0; i <= 1600; i++) {
    const x = i / 1600
    const distance = Math.abs(x - center)
    let height = 0.026 + 0.33 * distance - 0.031 * layer
    for (let octave = 0; octave < 8; octave++) {
      const f = 2 ** octave
      const u = (x + layer * 2) * 7 * f
      const k = Math.floor(u)
      height += ((mix(noise(k), noise(k + 1), u - k) - 0.5) * 0.1) / f ** 0.78
    }
    const tree = noise(i + layer * 100) ** 5 * (0.002 + layer * 0.002)
    path.lineTo(x * w, h * (1 - height - tree))
  }
  path.lineTo(w, h)
  path.closePath()
  return path
}

type Brush = CanvasRenderingContext2D

function paintSky(
  c: Brush,
  w: number,
  h: number,
  at: number,
  mountains: Path2D[]
) {
  const colors = palette(at)
  const sky = c.createLinearGradient(0, 0, 0, h)
  sky.addColorStop(0, colors[0])
  sky.addColorStop(0.54, colors[1])
  sky.addColorStop(0.94, colors[2])
  sky.addColorStop(1, colors[3])
  c.fillStyle = sky
  c.fillRect(0, 0, w, h)
  const r = Math.min(w, h) * 0.065
  const sx = w * (0.615 + at * 0.022)
  const sy = h * (0.795 + 0.098 * at)
  const moon = Math.max(0, at - 2)
  const mx = w * 0.32
  const my = h * (0.84 - 0.09 * moon)
  const orb = (
    x: number,
    y: number,
    radius: number,
    alpha: number,
    light: string
  ) => {
    c.globalAlpha = alpha
    const glow = c.createRadialGradient(x, y, 0, x, y, radius * 6)
    glow.addColorStop(0, `${light}ee`)
    glow.addColorStop(0.24, `${light}70`)
    glow.addColorStop(1, `${light}00`)
    c.fillStyle = glow
    c.fillRect(x - radius * 6, y - radius * 6, radius * 12, radius * 12)
    c.fillStyle = light
    c.beginPath()
    c.arc(x, y, radius, 0, Math.PI * 2)
    c.fill()
  }
  orb(sx, sy, r, 1 - moon, '#fff3c6')
  orb(mx, my, r * 0.72, moon, '#e0f6ff')
  c.fillStyle = '#fff7e4'
  for (let i = 1; i < 370; i++) {
    const x = noise(i) * w,
      y = noise(i + 400) * h * 0.86
    const size = 0.4 + noise(i + 800) ** 6 * 1.6
    c.globalAlpha = (0.18 + at * 0.23) * noise(i + 200)
    c.fillRect(x, y, size, size)
    if (size > 1.8) {
      c.fillRect(x - 3, y + 0.6, 8, 0.7)
      c.fillRect(x + 0.6, y - 4, 0.7, 10)
    }
  }
  for (let i = 1; i < 78; i++) {
    c.globalAlpha = noise(i) * 0.13
    c.fillRect(
      noise(i + 20) * w - w * 0.12,
      (0.76 + noise(i + 100) * 0.21) * h,
      w * noise(i + 77) * 0.28,
      0.4 + noise(i) * 1.1
    )
  }
  c.globalAlpha = 1
  for (const [i, path] of mountains.entries()) {
    const fog = c.createLinearGradient(0, h * 0.84, 0, h)
    fog.addColorStop(0, colors[4 + i])
    fog.addColorStop(1, i === 3 ? colors[7] : colors[3 + i])
    c.fillStyle = fog
    c.fill(path)
  }
  const lake = c.createLinearGradient(0, h, 0, h / 0.77)
  lake.addColorStop(0, colors[3])
  lake.addColorStop(0.13, colors[4])
  lake.addColorStop(0.57, colors[6])
  lake.addColorStop(1, colors[7])
  c.fillStyle = lake
  c.fillRect(0, h, w, h / 0.77 - h + 1)
  return {
    sx,
    mx,
    moon,
    sunlight: (1 - moon) * Math.min(1, 2.25 - Math.min(at, 2)),
    light: colors[3],
  }
}

function meteor(c: Brush, x: number, y: number, span: number, phase: number) {
  if (phase >= 1) return
  c.save()
  c.translate(x - phase * span, y + phase * span * 0.54)
  c.rotate(-0.495)
  c.globalAlpha = Math.sin(phase * Math.PI) * 0.96
  const length = span * 0.54
  const trail = c.createLinearGradient(0, 0, length, 0)
  trail.addColorStop(0, '#fff5cf')
  trail.addColorStop(1, '#e7f6ff00')
  c.fillStyle = trail
  c.fillRect(0, -0.7, length, 1.4)
  c.fillStyle = '#fff'
  c.shadowColor = '#fff4d0'
  c.shadowBlur = 7
  c.beginPath()
  c.arc(0, 0, 1.8, 0, 2 * Math.PI)
  c.fill()
  c.restore()
}

function lakeSurface(
  c: Brush,
  w: number,
  h: number,
  time: number,
  sky: ReturnType<typeof paintSky>
) {
  c.save()
  c.translate(0, h * 0.77)
  const depth = h * 0.23
  for (let i = 1; i <= 840; i++) {
    const d = noise(i) ** 1.5
    const phase = time * (1.1 + noise(i + 8)) + i
    const y = d * depth + Math.sin(phase) * d * 2
    const width = (2 + noise(i + 23) * 16) * (0.3 + d)
    const shine = (1 + Math.sin(phase)) * 0.5
    if (i % 2 === 0) {
      const offset = (noise(i + 72) - 0.5) * (0.09 + 0.31 * d) * w
      const lunar = i % 4 === 0
      const light = lunar ? sky.moon : sky.sunlight
      c.fillStyle = lunar ? '#dbf5ff' : sky.light
      c.globalAlpha = light * shine * (1 - d) * 0.95
      c.fillRect(
        (lunar ? sky.mx : sky.sx) + offset + Math.sin(phase) * 5,
        y,
        width,
        1 + d
      )
    } else {
      c.fillStyle = i % 3 ? sky.light : '#091530'
      c.globalAlpha = 0.04 + 0.18 * shine
      c.fillRect(
        noise(i + 61) * w + Math.cos(phase) * 6,
        y,
        width * 1.8,
        0.7 + d
      )
    }
  }
  c.restore()
}

function sailboat(
  c: Brush,
  w: number,
  h: number,
  time: number,
  at: number,
  hull: Path2D
) {
  c.save()
  const scale = Math.min(w, h) / 620
  c.translate(
    w * (0.42 + at * 0.055 + 0.052 * Math.sin(time * 0.13)),
    h * 0.833 + Math.sin(time * 1.9) * 1.5
  )
  c.scale(scale, scale)
  c.fillStyle = '#ffe7bf'
  for (let i = 0; i < 18; i++) {
    c.globalAlpha = 0.18 + 0.13 * Math.sin(i - time * 2)
    c.fillRect(
      -36 - i * 2 + noise(i) * 12,
      1 + noise(i + 5) * 5,
      8 + noise(i) * 12,
      1
    )
  }
  c.fillStyle = '#091127'
  for (let i = 0; i < 19; i++) {
    c.globalAlpha = 0.42 - i * 0.021
    c.fillRect(
      -14 + i * 0.7 + Math.sin(time * 2 - i) * 4,
      2 + i * 1.6,
      28 - i * 1.4,
      1.2
    )
  }
  c.globalAlpha = 1
  c.rotate(Math.sin(time * 1.9 + 0.8) * 0.042)
  c.fill(hull)
  c.fillStyle = '#ffd591'
  c.fillRect(0, -43, 1, 38)
  c.fillRect(-18, -6, 36, 1)
  c.restore()
}

export function animateLake(
  canvas: HTMLCanvasElement,
  initial: number,
  reduced: boolean
) {
  if (typeof Path2D === 'undefined' || typeof ResizeObserver === 'undefined') {
    return
  }
  const screen = canvas.getContext('2d')
  const layer = document.createElement('canvas')
  const buffer = layer.getContext('2d')
  if (!screen || !buffer) return
  const ctx = screen,
    background = buffer
  const hull = new Path2D(
    'M-19 -5 L19 -5 L12 0 H-12 Z M0 -7 H-15 Q-5 -19 0 -43 Z M2 -7 V-37 L15 -7Z'
  )
  let at = initial,
    target = initial,
    time = 0,
    last = 0,
    frame = 0
  let w = 0,
    h = 0
  let mountains: Path2D[] = []
  let sky: ReturnType<typeof paintSky> | undefined
  function render(now: number) {
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 0
    if (dt >= 0.032 || !last || reduced) {
      last = now
      time += dt
      if (at !== target) {
        at =
          reduced || Math.abs(target - at) < 0.002
            ? target
            : mix(at, target, 1 - Math.exp(-dt * 4.8))
        sky = undefined
      }
      sky ??= paintSky(background, w, h * 0.77, at, mountains)
      ctx.drawImage(layer, 0, 0, w, h)
      if (!reduced) {
        meteor(ctx, w * 0.96, h * 0.035, w * 0.32, ((time + 0.25) % 6) / 1.5)
        meteor(ctx, w * 0.32, h * 0.36, w * 0.28, ((time + 5) % 8) / 1.7)
      }
      lakeSurface(ctx, w, h, time, sky)
      sailboat(ctx, w, h, time, at, hull)
    }
    if (!reduced) frame = requestAnimationFrame(render)
  }
  function resize() {
    if (w === canvas.clientWidth && h === canvas.clientHeight) return
    cancelAnimationFrame(frame)
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h) return
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    layer.width = canvas.width = Math.round(w * ratio)
    layer.height = canvas.height = Math.round(h * ratio)
    for (const c of [ctx, background]) c.setTransform(ratio, 0, 0, ratio, 0, 0)
    mountains = Array.from({ length: 4 }, (_, i) => ridge(i, w, h * 0.77))
    sky = undefined
    last = 0
    render(performance.now())
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()
  return {
    move(to: number) {
      target = Math.max(0, Math.min(3, to))
      if (reduced && w && h) render(performance.now())
    },
    stop() {
      observer.disconnect()
      cancelAnimationFrame(frame)
    },
  }
}

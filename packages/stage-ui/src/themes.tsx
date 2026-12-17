import { useCallback, useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { HEARTBEATS, type Foley, type Heartbeat } from '@rain/foley-audio'

export type Environment = 'ink-bamboo' | 'lantern-pulse' | 'coldwar-dossier' | 'paper'
export const environments = {
  'ink-bamboo': {
    label: '案卷笔录', mode: '证词对照', code: 'CASE / 01', intro: '同一片竹林，四份口供。', session: '检非违使 · 取证席',
    ending: '案卷封存', artifact: '附卷口供', seal: '验讫', caption: '卷宗',
  },
  'lantern-pulse': {
    label: '地板拾音', mode: '脉冲监测', code: 'PULSE / 02', intro: '灯只开了一线。屋里的人都在听。', session: '夜间监听 · 宅邸',
    ending: '记录终止', artifact: '现场记事', seal: '笔记', caption: '监听',
  },
  'coldwar-dossier': {
    label: '频段监听', mode: '讯问记录', code: 'RX / 03', intro: '收到电文，不等于知道它说了什么。', session: '讯问室 · 值班记录',
    ending: '记录移交', artifact: '情报附页', seal: '机密', caption: '截获',
  },
  paper: {
    label: '演出记录', mode: '阅读模式', code: 'LOCAL / JSON', intro: '逐句阅读，根据线索选择下一步。', session: '本地剧本',
    ending: '演出完毕', artifact: '附页', seal: '存档', caption: '剧本',
  },
} as const

type PulseProps = { engine: RefObject<Foley | null>; heartbeat?: Heartbeat; sound: boolean; hold?: boolean }

function pulseState({ engine, heartbeat, sound, hold }: PulseProps, elapsed: number) {
  if (!heartbeat || hold) return null
  const measured = sound ? engine.current?.readHeartbeat() : null
  const { bpm, split, intensity } = HEARTBEATS[heartbeat]
  if (measured?.kind === heartbeat) return { ...measured, split, intensity, clock: 'audio' }
  const period = 60 / bpm
  const phase = (elapsed / period) % 1
  const remainder = (phase * period - split + period) % period
  const strength = Math.max(Math.exp(-phase * period * 30), Math.exp(-remainder * 40) * .55)
  return { bpm, phase, strength, split, intensity, clock: 'visual' }
}

type Paint = (ctx: CanvasRenderingContext2D, width: number, height: number, seconds: number, reduced: boolean) => void

// Only animate when visible and motion is allowed; cap the backing buffer size.
function useCanvas(draw: Paint, animated: boolean) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0, width = 1, height = 1, last = -Infinity
    const start = performance.now()
    function render(time: number) {
      if (ctx && time - last >= 32) {
        last = time
        draw(ctx, width, height, motion.matches ? 0 : Math.max(0, (time - start) * .001), motion.matches)
      }
      if (animated && !motion.matches && !document.hidden) frame = requestAnimationFrame(render)
    }
    function redraw() {
      if (!canvas || !ctx) return
      cancelAnimationFrame(frame)
      width = Math.max(1, canvas.clientWidth)
      height = Math.max(1, canvas.clientHeight)
      const scale = Math.min(window.devicePixelRatio || 1, 1.5)
      canvas.width = Math.ceil(width * scale)
      canvas.height = Math.ceil(height * scale)
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      last = -Infinity
      render(performance.now())
    }
    const observer = new ResizeObserver(redraw)
    observer.observe(canvas)
    motion.addEventListener('change', redraw)
    document.addEventListener('visibilitychange', redraw)
    // Child effects can paint before the parent installs the new audio scene.
    // An extra static draw admits that new clock without continuous motion.
    redraw()
    if (motion.matches && animated && !document.hidden) {
      frame = requestAnimationFrame(() => {
        last = -Infinity
        render(performance.now())
      })
    }
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      motion.removeEventListener('change', redraw)
      document.removeEventListener('visibilitychange', redraw)
    }
  }, [draw, animated])
  return ref
}

function bell(x: number, center: number, width: number) {
  return Math.exp(-(((x - center) / width) ** 2))
}

function trace(x: number, split: number) {
  return .11 * bell(x, -.035, .018) - .28 * bell(x, .012, .01) + bell(x, .028, .014)
    - .47 * bell(x, .049, .011) + .19 * bell(x, split, .035)
}

export function HeartMonitor({ engine, heartbeat, sound, hold }: PulseProps) {
  const clockLabel = useRef<HTMLDivElement>(null)
  const draw = useCallback<Paint>((g, w, h, elapsed, reduced) => {
    const p = pulseState({ engine, heartbeat, sound, hold }, elapsed)
    const reference = clockLabel.current
    const clock = p?.clock ?? 'idle'
    if (reference && reference.dataset.heartbeatClock !== clock) reference.dataset.heartbeatClock = clock
    g.clearRect(0, 0, w, h)
    const baseline = h * .55
    g.strokeStyle = p ? '#E7927E' : '#776359'
    g.lineWidth = 1.15
    g.beginPath()
    for (let x = 0; x <= w; x++) {
      let value = 0
      if (p) {
        const time = (reduced ? .5 : p.phase) * 60 / p.bpm - (1 - x / w) * 2.5
        const period = 60 / p.bpm
        const phaseTime = time - Math.floor(time / period + .25) * period
        value = trace(phaseTime, p.split) * (.54 + p.intensity * .30)
      }
      const y = baseline - value * (h * .54)
      if (x === 0) g.moveTo(x, y); else g.lineTo(x, y)
    }
    g.stroke()
  }, [engine, heartbeat, sound, hold])
  const canvas = useCanvas(draw, !!heartbeat && !hold)
  const bpm = heartbeat && !hold ? HEARTBEATS[heartbeat].bpm : 0
  return <div className="ra-heart-monitor" ref={clockLabel} data-heartbeat-bpm={bpm} data-heartbeat-clock="idle">
    <span className="ra-heart-title">脉冲</span>
    <canvas ref={canvas} aria-hidden="true" />
    <span className="ra-heart-value" aria-label={bpm ? '每分钟 ' + bpm + ' 次' : '没有心跳信号'}>
      <b>{bpm || '—'}</b><small> BPM</small>
    </span>
  </div>
}

function seeded(n: number) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

const stems = Array.from({ length: 19 }, (_, i) => ({
  i, k: seeded(i + 1), far: i < 11, bend: seeded(i + 59), thickness: seeded(i + 15), base: seeded(i + 34),
  joints: Array.from({ length: 7 }, (_, j) => ({
    j, spacing: seeded(i * 13 + j), leafSizes: Array.from({ length: 3 }, (_, l) => seeded(i * 25 + j * 3 + l)),
  })),
}))
function bamboo(g: CanvasRenderingContext2D, w: number, h: number, t: number) {
  g.fillStyle = '#0F1412'; g.fillRect(0, 0, w, h)
  for (const { i, k, far, bend, thickness, base: offset, joints } of stems) {
    const x = w * (.47 + k * .61)
    const lean = (.09 + bend * .13) * Math.min(h, w * .82)
    const sway = Math.sin(t * .7 + k * 6) * (far ? 5 : 12)
    const top = x - lean + sway
    const neck = 1.5 + thickness * (far ? 3.8 : 8)
    const base = x + (offset - .5) * 80
    g.strokeStyle = far ? (i % 2 ? '#233029' : '#1B2721') : (i % 2 ? '#324439' : '#27382F')
    g.lineWidth = neck
    g.beginPath(); g.moveTo(base, h + 25); g.quadraticCurveTo(x, h * .44, top, -30); g.stroke()
    for (const { j, spacing, leafSizes } of joints) {
      const y = (j + spacing) * h / 7
      const u = 1 - y / h
      const stem = base * (1 - u) ** 2 + 2 * x * u * (1 - u) + top * u ** 2
      g.fillStyle = far ? '#334238' : '#3A4C40'
      g.fillRect(stem - neck * .64, y, neck * 1.28, 1.5)
      if ((i + j) % 3) continue
      for (let l = 0; l < leafSizes.length; l++) {
        const size = 18 + (far ? 17 : 28) * leafSizes[l]!
        const side = (i + l) % 2 ? -1 : 1
        const yy = y - (l + 1) * 8, xx = stem + side * size
        g.beginPath(); g.moveTo(stem, y); g.quadraticCurveTo(xx, yy - 13, xx + side * 5, yy)
        g.quadraticCurveTo(xx - side * 14, yy + 5, stem, y); g.fill()
      }
    }
  }
  for (let i = 0; i < 3; i++) {
    const x = w * (.68 + .15 * Math.sin(t * .14 + i * 2.5)), y = h * (.35 + i * .19)
    g.save(); g.translate(x, y); g.scale(1.65, .29)
    const fog = g.createRadialGradient(0, 0, 0, 0, 0, Math.max(w * .38, 80))
    fog.addColorStop(0, 'rgba(173,190,167,.14)'); fog.addColorStop(1, 'rgba(173,190,167,0)')
    g.fillStyle = fog; g.fillRect(-w, -w, w * 2, w * 2); g.restore()
  }
  const reading = g.createLinearGradient(0, 0, w, 0)
  reading.addColorStop(0, 'rgba(15,20,18,.88)')
  reading.addColorStop(w <= 600 ? .47 : .25, 'rgba(15,20,18,.75)')
  reading.addColorStop(1, 'rgba(15,20,18,.08)')
  g.fillStyle = reading; g.fillRect(0, 0, w, h)
}

function lantern(g: CanvasRenderingContext2D, w: number, h: number, t: number, energy: number, strength: number) {
  g.fillStyle = '#0A090B'; g.fillRect(0, 0, w, h)
  const x = w * .79, y = h * .33
  const ray = Math.max(30, Math.min(w, h) * (.61 - energy * .22 - strength * .023))
  const flicker = Math.sin(t * 4.7) * .018 + Math.sin(t * 9.1) * .006
  g.save(); g.translate(x, y); g.scale(.71, 1.24)
  const glow = g.createRadialGradient(0, 0, 0, 0, 0, ray)
  glow.addColorStop(0, 'rgba(201,138,61,.35)')
  glow.addColorStop(.32, 'rgba(97,59,30,.21)')
  glow.addColorStop(1, 'rgba(41,18,16,0)')
  g.globalAlpha = .92 + flicker
  g.fillStyle = glow; g.fillRect(-ray, -ray, ray * 2, ray * 2); g.restore()
  for (let i = 0; i < 12; i++) {
    g.strokeStyle = i % 3 ? 'rgba(173,105,54,.07)' : 'rgba(45,19,18,.43)'
    g.beginPath(); g.moveTo(w * (.16 + i * .038), h)
    g.lineTo(w * (.55 + i * .012), h * .68); g.stroke()
  }
  g.fillStyle = '#17100E'; g.fillRect(x - 37, y - 42, 74, 84)
  g.fillStyle = '#25170F'; g.fillRect(x - 31, y - 36, 62, 72)
  g.fillStyle = '#0A090B'; g.fillRect(x - 25, y - 30, 50, 60)
  g.fillStyle = '#C98A3D'; g.globalAlpha = .58 + flicker * 4; g.fillRect(x - 1, y - 28, 2, 56)
  g.globalAlpha = 1
}

const dust = Array.from({ length: 42 }, (_, i) => ({ x: seeded(i + 1), y: seeded(i + 45) }))
function dossier(g: CanvasRenderingContext2D, w: number, h: number, t: number) {
  g.fillStyle = '#101414'; g.fillRect(0, 0, w, h)
  const x = w * .79, y = h * .2, ray = Math.max(120, Math.min(w, h) * .79)
  const lamp = g.createRadialGradient(x, y, 0, x, y, ray)
  lamp.addColorStop(0, 'rgba(217,155,67,.19)')
  lamp.addColorStop(1, 'rgba(217,155,67,0)')
  g.fillStyle = lamp; g.fillRect(0, 0, w, h)
  g.save(); g.beginPath()
  g.moveTo(w * .71, 0); g.lineTo(w, 0); g.lineTo(w, h * .73); g.lineTo(w * .43, h * .60)
  g.closePath(); g.clip()
  for (let i = -2; i < 10; i++) {
    const band = i * h * .09
    g.fillStyle = i % 2 ? '#40382A' : '#302D24'
    g.beginPath(); g.moveTo(w * .39, band); g.lineTo(w, band + h * .18)
    g.lineTo(w, band + h * .225); g.lineTo(w * .39, band + h * .045); g.fill()
  }
  for (const [i, dot] of dust.entries()) {
    const x = w * (.43 + ((dot.x + t * .006) % 1) * .58)
    const y = h * ((dot.y + t * (.004 + dot.x * .006)) % 1) * .73
    g.fillStyle = i % 4 ? 'rgba(237,221,176,.19)' : 'rgba(237,221,176,.32)'
    g.fillRect(x, y, 1 + dot.x * 1.2, 1 + dot.x * 1.2)
  }
  g.restore()
}

export function ThemeCanvas({ theme, engine, heartbeat, sound, hold }: PulseProps & { theme: Environment }) {
  const draw = useCallback<Paint>((g, w, h, elapsed, reduced) => {
    if (theme === 'ink-bamboo') bamboo(g, w, h, elapsed)
    else if (theme === 'coldwar-dossier') dossier(g, w, h, elapsed)
    else if (theme === 'lantern-pulse') {
      const now = pulseState({ engine, heartbeat, sound, hold }, elapsed)
      lantern(g, w, h, elapsed, now?.intensity ?? 0, reduced ? 0 : now?.strength ?? 0)
    } else {
      g.fillStyle = '#161719'; g.fillRect(0, 0, w, h)
    }
  }, [theme, engine, heartbeat, sound, hold])
  const ref = useCanvas(draw, theme !== 'paper')
  return <canvas className="ra-weather ra-theme-canvas" data-atmosphere={theme} aria-hidden="true" ref={ref} />
}

export function ThemeObject({ theme }: { theme: Environment }) {
  const profile = environments[theme]
  return <div className="ra-theme-object" aria-hidden="true">
    <div className="ra-object-index">{profile.code}</div>
    <div className="ra-object-face"><i /><i /><i /></div>
    <div className="ra-object-note"><span>{profile.label}</span><span>{profile.caption}</span></div>
  </div>
}

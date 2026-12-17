import { useEffect, useRef } from 'react'

type Weather = 'clear' | 'drizzle' | 'storm'
type Lamp = 'off' | 'amber' | 'rise' | 'galaxy'
type Drop = { x: number; y: number; length: number; speed: number; alpha: number }

export function WeatherWindow({ weather, lamp }: { weather: Weather; lamp: Lamp }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const surface = canvas.current
    const g = surface?.getContext('2d')
    if (!surface || !g) return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let width = 1, height = 1, frame = 0, start = -1, previous = -1
    let drops: Drop[] = []
    let night: HTMLCanvasElement | undefined
    const intensity = weather === 'storm' ? 1 : weather === 'drizzle' ? .36 : 0
    function shell() {
      // Paint the static city and glass once per resize; no gradient or random allocation per frame.
      const city = document.createElement('canvas')
      city.width = Math.ceil(width); city.height = Math.ceil(height)
      const ctx = city.getContext('2d')
      if (!ctx) return city
      ctx.fillStyle = '#0C0F12'; ctx.fillRect(0, 0, width, height)
      const glow = ctx.createRadialGradient(width * .84, height * .28, 0, width * .82, height * .39, width * .69)
      glow.addColorStop(0, weather === 'clear' ? '#23201B' : '#252528')
      glow.addColorStop(.43, '#15191D'); glow.addColorStop(1, '#0C0F12')
      ctx.fillStyle = glow; ctx.fillRect(0, 0, width, height)
      const sky = .48 * height
      for (let i = 0; i < 17; i++) {
        const x = (i * .081 - .11) * width
        const h = height * (.14 + ((i * 19) % 23) / 73)
        const top = sky + height * .34 - h
        ctx.fillStyle = i % 3 === 0 ? '#161A1C' : i % 3 === 1 ? '#121619' : '#101315'
        ctx.fillRect(x, top, width * (.064 + i % 4 / 120), h + height * .23)
        for (let j = 0; j < 4; j++) for (let k = 0; k < 3; k++) {
          if ((j * 7 + i * 11 + k) % 9 > 2) continue
          ctx.fillStyle = (j + i + k) % 5 ? '#292827' : '#534333'
          ctx.fillRect(x + (k + 1) * width * .015, top + (j + 1) * h * .15, Math.max(2, width * .004), height * .008)
        }
      }
      ctx.fillStyle = '#251E1A'; ctx.fillRect(width * .91, height * .66, 2, height * .34)
      const fade = ctx.createLinearGradient(width * .21, 0, width * .81, 0)
      fade.addColorStop(0, 'rgba(12,15,18,.91)'); fade.addColorStop(1, 'rgba(12,15,18,.18)')
      ctx.fillStyle = fade; ctx.fillRect(0, 0, width, height)
      ctx.fillStyle = 'rgba(6,8,9,.65)'
      ctx.fillRect(width * .7, 0, 2, height)
      ctx.fillRect(0, height * .82, width, 2)
      return city
    }
    function draw(time: number) {
      if (!g) return
      if (start < 0) start = time
      const dt = previous < 0 ? 0 : Math.min((time - previous) * .001, .05)
      previous = time
      if (night) g.drawImage(night, 0, 0)
      if (lamp !== 'off') {
        const elapsed = time - start
        const levels = lamp === 'amber' ? 1 : motion.matches ? 6 : Math.min(6, 1 + Math.floor(elapsed / 300))
        for (let level = 0; level < levels; level++) {
          const x = width * .82
          const y = height * (.76 - level * .056)
          g.fillStyle = 'rgba(229,160,85,.13)'; g.fillRect(x - 7, y - 6, 32, 17)
          g.fillStyle = '#B78048'; g.fillRect(x, y, 17, 5)
        }
        if (lamp === 'galaxy') {
          // Lamp clusters spread past the first six floors with the live broadcast.
          const stars = motion.matches ? 24 : Math.min(24, Math.max(0, Math.floor((elapsed - 850) / 53)))
          for (let i = 0; i < stars; i++) {
            const x = width * (.48 + ((i * 29) % 50) / 105)
            const y = height * (.49 + ((i * 43) % 30) / 96)
            g.fillStyle = 'rgba(229,160,85,.09)'; g.fillRect(x - 4, y - 4, 16, 11)
            g.fillStyle = i % 4 === 0 ? '#E5A055' : '#876B50'
            g.fillRect(x, y, 4 + (i % 3), 2 + (i % 2))
          }
        }
      }
      for (const drop of drops) {
        drop.y += dt * drop.speed
        if (drop.y > height + drop.length) drop.y -= height + drop.length * 2
        const x = drop.x + drop.y * .032
        g.strokeStyle = `rgba(198,213,209,${drop.alpha})`
        g.lineWidth = 1
        g.beginPath(); g.moveTo(x, drop.y); g.lineTo(x - drop.length * .032, drop.y - drop.length); g.stroke()
      }
      if (!motion.matches && !document.hidden && (intensity > 0 || ((lamp === 'rise' || lamp === 'galaxy') && time - start < 2300))) frame = requestAnimationFrame(draw)
    }
    function redraw() {
      if (!surface || !g) return
      cancelAnimationFrame(frame)
      previous = -1
      width = Math.max(1, surface.clientWidth); height = Math.max(1, surface.clientHeight)
      const scale = Math.min(window.devicePixelRatio || 1, 1.6)
      surface.width = Math.ceil(width * scale); surface.height = Math.ceil(height * scale)
      g.setTransform(scale, 0, 0, scale, 0, 0)
      night = shell()
      const count = Math.round(Math.min(150, width * .16) * intensity)
      drops = Array.from({ length: count }, () => ({
        x: Math.random() * (width + 60) - 45, y: Math.random() * height,
        length: 4 + Math.random() * 20 * intensity,
        speed: 28 + Math.random() * 110 * intensity,
        alpha: .045 + Math.random() * .21,
      }))
      draw(performance.now())
    }
    const resize = new ResizeObserver(redraw)
    resize.observe(surface)
    motion.addEventListener('change', redraw)
    document.addEventListener('visibilitychange', redraw)
    redraw()
    return () => {
      resize.disconnect()
      cancelAnimationFrame(frame)
      motion.removeEventListener('change', redraw)
      document.removeEventListener('visibilitychange', redraw)
    }
  }, [weather, lamp])
  return <canvas className="ra-weather" ref={canvas} aria-hidden="true" data-weather={weather} data-lamp={lamp} />
}

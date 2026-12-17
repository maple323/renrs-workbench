import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Foley } from '@rain/foley-audio'
import { hasRequiredClues, isChoiceAvailable } from '@rain/scenario/choices'
import type { Choice, Mix, Story } from '@rain/scenario'
import { WeatherWindow } from './weather'

const TAPE = 'ARC-2017-0723-B'
const MIXES: { id: Mix; label: string; short: string }[] = [
  { id: 'left', label: '只听左声道', short: 'L' },
  { id: 'stereo', label: '双声道', short: 'L+R' },
  { id: 'right', label: '只听右声道', short: 'R' },
]
const WEATHER_NAMES = { clear: '晴夜', drizzle: '细雨', storm: '暴雨' }
const number = (n: number) => String(n).padStart(2, '0')
const toSeconds = (clock: string) => clock.split(':').reduce((time, field) => time * 60 + Number(field), 0)

function Waveforms({ engine, sound, mix }: {
  engine: RefObject<Foley | null>
  sound: boolean
  mix: Mix
}) {
  const surface = useRef<HTMLCanvasElement>(null)
  const levelLeft = useRef<HTMLSpanElement>(null)
  const levelRight = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const canvas = surface.current
    const g = canvas?.getContext('2d')
    if (!canvas || !g) return
    const channels = [new Float32Array(256), new Float32Array(256)]
    const levels = [levelLeft.current, levelRight.current]
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let width = 0, height = 0, frame = 0, last = -Infinity, lastLevel = -Infinity
    function draw(time: number) {
      if (!g) return
      if (time - last >= (motion.matches ? 250 : 32)) {
        last = time
        if (sound) engine.current?.readWaveforms(channels[0]!, channels[1]!)
        g.clearRect(0, 0, width, height)
        for (let i = 0; i < channels.length; i++) {
          const input = channels[i]!
          const blocked = (i === 0 && mix === 'right') || (i === 1 && mix === 'left')
          const center = (.25 + .5 * i) * height
          g.strokeStyle = blocked || !sound ? '#555C53' : '#52D69A'
          g.lineWidth = 1
          g.beginPath()
          let squareSum = 0
          for (let j = 0; j < input.length; j++) {
            const amplitude = blocked || !sound ? 0 : input[j]!
            squareSum += amplitude * amplitude
            const y = center - Math.max(-1, Math.min(1, amplitude * 4.5)) * height * .21
            const x = j * width / (input.length - 1)
            if (j === 0) g.moveTo(x, y); else g.lineTo(x, y)
          }
          g.stroke()
          if (time - lastLevel >= 300) {
            const db = Math.round(20 * Math.log10(Math.sqrt(squareSum / input.length)))
            const label = Number.isFinite(db) && db > -90 ? `${db}` : '−∞'
            if (levels[i] && levels[i]!.textContent !== label) levels[i]!.textContent = label
          }
        }
        if (time - lastLevel >= 300) lastLevel = time
      }
      if (sound && !document.hidden) frame = requestAnimationFrame(draw)
    }
    function redraw() {
      if (!canvas || !g) return
      cancelAnimationFrame(frame)
      width = canvas.clientWidth; height = canvas.clientHeight
      const scale = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.ceil(width * scale); canvas.height = Math.ceil(height * scale)
      g.setTransform(scale, 0, 0, scale, 0, 0)
      last = -Infinity; lastLevel = -Infinity
      draw(performance.now())
    }
    const observer = new ResizeObserver(redraw)
    observer.observe(canvas)
    document.addEventListener('visibilitychange', redraw)
    redraw()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      document.removeEventListener('visibilitychange', redraw)
    }
  }, [engine, sound, mix])
  return <div className="ra-wave" aria-hidden="true">
    <div className="ra-wave-channels"><span>L</span><span>R</span></div>
    <canvas ref={surface} />
    <div className="ra-wave-levels"><span ref={levelLeft}>−∞</span><span ref={levelRight}>−∞</span></div>
  </div>
}

export function Stage({ story }: { story: Story }) {
  const nodes = useMemo(() => new Map(story.nodes.map((node) => [node.id, node])), [story])
  const [id, setId] = useState(story.start)
  const [mix, setMix] = useState<Mix>('stereo')
  const [clues, setClues] = useState<ReadonlySet<string>>(() => new Set())
  const [active, setActive] = useState(false)
  const [sound, setSound] = useState(false)
  const [busySound, setBusySound] = useState(false)
  const [notice, setNotice] = useState('')
  const foley = useRef<Foley | null>(null)
  const audioGeneration = useRef(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)
  const node = nodes.get(id)
  const ending = story.endings.includes(id)
  const clock = active ? node?.clock ?? '19:50:00' : '19:50:00'
  const remaining = Math.max(0, 20 * 3600 - toSeconds(clock))

  useEffect(() => () => {
    audioGeneration.current++
    const engine = foley.current
    foley.current = null
    if (engine) void engine.dispose().catch(() => undefined)
  }, [])
  useEffect(() => {
    foley.current?.setScene(active && node ? node.audio : null)
  }, [active, node])
  useEffect(() => { foley.current?.setMix(mix) }, [mix])
  useEffect(() => {
    if (moved.current) {
      heading.current?.focus()
      moved.current = false
    }
  }, [id, active])

  async function toggleSound(shouldEnable: boolean) {
    if (busySound) return
    setBusySound(true)
    const generation = ++audioGeneration.current
    try {
      if (shouldEnable) {
        if (!foley.current) {
          foley.current = new Foley()
          foley.current.setMix(mix)
          foley.current.setScene(active && node ? node.audio : null)
        }
        await foley.current.enable()
      } else {
        await foley.current?.mute()
      }
      if (generation !== audioGeneration.current) return
      setSound(shouldEnable)
      setNotice('')
    } catch {
      if (generation !== audioGeneration.current) return
      setNotice(shouldEnable ? '此浏览器未能开启声音，仍可使用声道开关完成剧情。' : '声音未能关闭，请再试一次。')
    } finally {
      if (generation === audioGeneration.current) setBusySound(false)
    }
  }

  function start(withSound: boolean) {
    moved.current = true
    setActive(true)
    if (withSound) void toggleSound(true)
  }

  function choose(choice: Choice) {
    if (!isChoiceAvailable(choice, clues, mix) || !nodes.has(choice.to)) return
    moved.current = true
    if (choice.clue) setClues((old) => new Set([...old, choice.clue!]))
    setId(choice.to)
  }

  function reset() {
    // A "silent" replay must not inherit even an in-flight sound opt-in.
    ++audioGeneration.current
    const previousEngine = foley.current
    foley.current = null
    if (previousEngine) void previousEngine.dispose().catch(() => undefined)
    setSound(false)
    setBusySound(false)
    setNotice('')
    moved.current = true
    setId(story.start)
    setMix('stereo')
    setClues(new Set())
    setActive(false)
  }

  if (!node) return <main role="alert">档案无法打开：找不到起始场景。</main>
  const artifact = active ? node.artifact : undefined
  return <div className="ra-root" data-node={active ? id : 'intro'} data-mix={mix}>
    <WeatherWindow weather={active ? node.stage.weather : 'clear'} lamp={active ? node.stage.lamp : 'amber'} />
    <header className="ra-hud" aria-label="调音台">
      <div className="ra-hud-inner">
        <div className="ra-tape-label">
          <span className={active ? 'ra-reels ra-reels--running' : 'ra-reels'} aria-hidden="true"><i /><i /></span>
          <span><b>{TAPE}</b><small>白杨里广播 / 原带</small></span>
        </div>
        <div className="ra-monitor">
          <Waveforms engine={foley} sound={sound} mix={mix} />
          <div className="ra-mix" role="group" aria-label="监听声道">
            {MIXES.map((control) => <button key={control.id} type="button"
              aria-label={control.label} title={control.label} data-mix-control={control.id}
              aria-pressed={mix === control.id} onClick={() => setMix(control.id)}>{control.short}</button>)}
          </div>
        </div>
        <div className="ra-timing">
          <span className="ra-timecode">{clock}</span>
          <span className={'ra-air' + (ending ? ' ra-air--live' : '')}>
            <i aria-hidden="true" /> <span>{ending ? 'ON AIR' : `开播 ${number(Math.floor(remaining / 60))}:${number(remaining % 60)}`}</span>
          </span>
        </div>
      </div>
    </header>
    {!active ? (
      <main className="ra-intro" id="ra-main">
        <div className="ra-intro-copy">
          <div className="ra-kicker"><i /> 白杨里 · 声音档案</div>
          <h1 tabIndex={-1} ref={heading}>{story.title}</h1>
          <p className="ra-intro-period"><time>19:50</time><span aria-hidden="true">→</span><time>20:00</time><span>直播前十分钟</span></p>
          <p className="ra-lead">气象站说，那一晚一滴雨也没下。<br />有人提着一口炒锅，敲响了录音室的门。</p>
          <div className="ra-start">
            <button type="button" className="ra-primary" data-start="sound" onClick={() => start(true)}>
              <span aria-hidden="true">▶</span> 开启声音，进入录音室
            </button>
            <button type="button" className="ra-secondary" data-start="silent" onClick={() => start(false)}>静音进入</button>
          </div>
          <p className="ra-caption">建议戴耳机。静音模式也能调查所有线索。</p>
        </div>
        <div className="ra-machine" aria-hidden="true">
          <div className="ra-machine-top"><span>TAPE ARCHIVE / B</span><span>19:50:00</span></div>
          <div className="ra-machine-reels"><i /><i /></div>
          <div className="ra-machine-bottom"><span>{TAPE}</span><span>◫</span></div>
        </div>
      </main>
    ) : (
      <main className={'ra-play' + (artifact ? ' ra-play--artifact' : '')} id="ra-main">
        <div className="ra-session">
          <span><i /> {ending ? '直播记录' : '录音室 / 白杨里'}</span>
          <button type="button" data-audio-toggle="" disabled={busySound}
            onClick={() => void toggleSound(!sound)}>{sound ? '关闭声音' : '开启声音'}</button>
        </div>
        <article className="ra-reading" aria-labelledby="ra-scene-title" key={id}>
          <div className="ra-scene">
            <div className="ra-kicker"><i /> <time>{clock}</time><span className="ra-kicker-divider" aria-hidden="true">/</span>{WEATHER_NAMES[node.stage.weather]}</div>
            <h1 id="ra-scene-title" tabIndex={-1} ref={heading}>{node.title}</h1>
            <div className="ra-prose">{node.text.map((line, i) => <p key={i}>{line}</p>)}</div>
          </div>
          {artifact && <aside className="ra-artifact" aria-labelledby="ra-artifact-title" data-artifact="">
            <div className="ra-artifact-label">白杨里 · 随带物件</div>
            <h2 id="ra-artifact-title">{artifact.title}</h2>
            {artifact.lines.map((line, i) => <p key={i}>{line}</p>)}
            <div className="ra-paper-ref">{TAPE}</div>
          </aside>}
          <div className="ra-actions">
            {ending ? (
              <div className="ra-ending"><span><i /> 录音完毕</span>
                <button className="ra-secondary" type="button" data-restart="" onClick={reset}>重听这盘带子</button></div>
            ) : (
              <div className="ra-choice-set" role="group" aria-label="接下来怎么做">
                <span className="ra-choices-caption">下一步</span>
                {node.choices.filter((choice) => hasRequiredClues(choice, clues)).map((choice, i) => {
                  const available = isChoiceAvailable(choice, clues, mix)
                  return <button className="ra-choice" type="button" key={`${choice.to}-${i}`}
                    aria-disabled={!available || undefined} data-choice-to={choice.to} onClick={() => choose(choice)}>
                    <span className="ra-choice-n" aria-hidden="true">{number(i + 1)}</span>
                    <span>{choice.label}{!available && <small>切到右声道 R，关闭左声道</small>}</span>
                    <span className="ra-choice-arrow" aria-hidden="true">{available ? '↗' : '·'}</span>
                  </button>
                })}
              </div>
            )}
          </div>
        </article>
      </main>
    )}
    {notice && <p role="status" className="ra-notice">{notice}</p>}
    <footer className="ra-footer"><span>白杨里广播 · 声学档案</span>
      {active && <span data-clue-count={clues.size}>已收录线索 <b>{number(clues.size)} / {number(story.clues.length)}</b></span>}
      <span className="ra-footer-code">FIELD RECORDING <i aria-hidden="true" /></span>
    </footer>
  </div>
}

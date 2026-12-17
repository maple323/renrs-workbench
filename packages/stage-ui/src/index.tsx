import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, RefObject } from 'react'
import { Foley, isHeartbeat } from '@rain/foley-audio'
import { hasRequiredClues, isChoiceAvailable } from '@rain/scenario/choices'
import type { Choice, Mix, Story } from '@rain/scenario'
import { WeatherWindow } from './weather'
import { HeartMonitor, ThemeCanvas, ThemeObject, environments } from './themes'
import type { Environment } from './themes'

const TAPE = 'ARC-2017-0723-B'
const MIXES: { id: Mix; label: string; short: string }[] = [
  { id: 'left', label: '只听左声道', short: 'L' },
  { id: 'stereo', label: '双声道', short: 'L+R' },
  { id: 'right', label: '只听右声道', short: 'R' },
]
const WEATHER_NAMES = { clear: '晴夜', drizzle: '细雨', storm: '暴雨' }
const number = (n: number) => String(n).padStart(2, '0')
function awardClues(held: ReadonlySet<string>, ...grants: (string | undefined)[]): ReadonlySet<string> {
  const newClues = grants.filter((clue): clue is string => !!clue && !held.has(clue))
  return newClues.length ? new Set([...held, ...newClues]) : held
}
const toSeconds = (clock: string) => clock.split(':').reduce((time, field) => time * 60 + Number(field), 0)

function Waveforms({ engine, sound, mix, inspection, peak, signal = '#52D69A' }: {
  engine: RefObject<Foley | null>
  sound: boolean
  mix: Mix
  inspection: boolean
  peak: boolean
  signal?: string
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
          g.strokeStyle = blocked ? '#555C53' : peak ? '#E97865' : !sound ? '#555C53' : signal
          g.lineWidth = 1
          g.beginPath()
          let squareSum = 0
          for (let j = 0; j < input.length; j++) {
            const amplitude = blocked || !sound ? 0 : input[j]!
            squareSum += amplitude * amplitude
            const y = center - Math.max(-1, Math.min(1, amplitude * (inspection ? 8 : 4.5))) * height * .21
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
  }, [engine, sound, mix, inspection, peak, signal])
  return <div className="ra-wave" aria-hidden="true">
    <div className="ra-wave-channels"><span>L</span><span>R</span></div>
    <canvas ref={surface} />
    <div className="ra-wave-levels"><span ref={levelLeft}>−∞</span><span ref={levelRight}>−∞</span></div>
  </div>
}

export function Stage({ story }: { story: Story }) {
  const nodes = useMemo(() => new Map(story.nodes.map((node) => [node.id, node])), [story])
  const [playhead, setPlayhead] = useState({ id: story.start, beatIndex: 0, visit: 0, clues: new Set<string>() as ReadonlySet<string> })
  const { id, beatIndex, visit, clues } = playhead
  const legacy = story.id === 'rain-archive-v2' && !story.theme
  const theme: Environment = story.theme ?? 'paper'
  const profile = environments[theme]
  const requiresMix = useMemo(() => story.nodes.some((item) => item.choices.some((choice) => choice.requiresMix)), [story])
  const [manualMix, setManualMix] = useState<{ visit: number; beatIndex: number; value: Mix } | null>(null)
  const [released, setReleased] = useState<string | null>(null)
  const [active, setActive] = useState(false)
  const [sound, setSound] = useState(false)
  const [busySound, setBusySound] = useState(false)
  const [notice, setNotice] = useState('')
  const foley = useRef<Foley | null>(null)
  const audioGeneration = useRef(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const reading = useRef<HTMLElement>(null)
  const moved = useRef(false)
  const leavingAdvance = useRef(false)
  const node = nodes.get(id)
  const beat = node?.beats[beatIndex]
  const ending = story.endings.includes(id)
  const clock = active ? node?.clock ?? '00:00:00' : nodes.get(story.start)?.clock ?? '00:00:00'
  const heartbeat = active ? node?.audio.beds.find(isHeartbeat) : undefined
  const clueNames = [...clues].map((clue) => story.meta?.clueLabels?.[clue] ?? clue)
  const latestClue = clueNames.at(-1)
  const status = !active ? '待机' : ending ? '结束' : theme === 'coldwar-dossier' ? '审讯中' : '记录中'
  const remaining = Math.max(0, 20 * 3600 - toSeconds(clock))
  const cueState = useMemo(() => {
    let weather = node?.stage.weather ?? 'clear'
    let lamp = node?.stage.lamp ?? 'amber'
    let artifact = null as NonNullable<typeof beat>['artifact']
    let authoredMix: Mix = 'stereo'
    let mixCue = -1
    let gainDb = 0
    let inspection = false
    let onAir = false
    for (let i = 0; i <= beatIndex; i++) {
      const item = node?.beats[i]
      if (!item) break
      if (item.artifact) artifact = item.artifact
      if (item.stage?.weather) weather = item.stage.weather
      if (item.stage?.lamp) lamp = item.stage.lamp
      if (item.hud?.mix) {
        authoredMix = item.hud.mix
        mixCue = i
      }
      if (item.hud?.gainDb !== undefined) gainDb = item.hud.gainDb
      if (item.hud?.waveform) inspection = item.hud.waveform === 'inspect'
      if (item.hud?.onAir) onAir = true
    }
    return { weather, lamp, artifact, authoredMix, mixCue, gainDb, inspection, onAir }
  }, [node, beatIndex])
  const mix = manualMix?.visit === visit && manualMix.beatIndex >= cueState.mixCue ? manualMix.value : cueState.authoredMix
  const onAir = active && (cueState.onAir || ending)
  const shake = active && beat?.hud?.shake === true
  const peak = active && beat?.hud?.meter === 'peak'
  const holdMs = active ? beat?.holdMs : undefined
  const holdKey = holdMs ? `${visit}:${beatIndex}` : null
  const waiting = holdKey !== null && released !== holdKey
  const lastBeat = !!node && beatIndex === node.beats.length - 1
  const showActions = lastBeat && !waiting

  useEffect(() => () => {
    audioGeneration.current++
    const engine = foley.current
    foley.current = null
    if (engine) void engine.dispose().catch(() => undefined)
  }, [])
  useEffect(() => {
    foley.current?.setScene(active && node ? node.audio : null)
  }, [active, node, visit])
  useEffect(() => { foley.current?.setMix(mix) }, [mix])
  useEffect(() => {
    foley.current?.setPerformance(active ? beat?.sfx ?? null : null, active ? cueState.gainDb : 0, !!holdMs)
  }, [active, beat, beatIndex, cueState.gainDb, holdMs, visit])
  useEffect(() => {
    if (!holdKey || !holdMs) return
    const timeout = window.setTimeout(() => setReleased(holdKey), holdMs)
    return () => window.clearTimeout(timeout)
  }, [holdKey, holdMs])
  useEffect(() => {
    if (moved.current) {
      heading.current?.focus()
      moved.current = false
    }
  }, [id, active, visit])
  useEffect(() => {
    if (!showActions || !leavingAdvance.current) return
    leavingAdvance.current = false
    reading.current?.querySelector<HTMLButtonElement>('[data-restart], [data-choice-to]:not([aria-disabled="true"])')?.focus()
  }, [showActions])

  function switchMix(value: Mix) {
    setManualMix({ visit, beatIndex, value })
  }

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
          foley.current.setPerformance(active ? beat?.sfx ?? null : null, active ? cueState.gainDb : 0, !!holdMs)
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
      setNotice(shouldEnable ? '此浏览器未能开启声音，仍可继续阅读。' : '声音未能关闭，请再试一次。')
    } finally {
      if (generation === audioGeneration.current) setBusySound(false)
    }
  }

  function start(withSound: boolean) {
    moved.current = true
    setPlayhead((old) => ({ ...old, clues: awardClues(old.clues, node?.clue, beat?.clue) }))
    setActive(true)
    if (withSound) void toggleSound(true)
  }

  function advance() {
    if (!active || waiting || lastBeat) return
    leavingAdvance.current = document.activeElement?.matches('[data-advance]') === true
    // A double tap may not use the old beat's permission to jump a newly entered hold.
    setPlayhead((old) => old.visit === visit && old.beatIndex === beatIndex
      ? { ...old, beatIndex: beatIndex + 1, clues: awardClues(old.clues, node?.beats[beatIndex + 1]?.clue) } : old)
  }

  function handleReadingKeys(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'ArrowRight' || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.target instanceof HTMLElement && event.target.closest('button, a, input, textarea, select, [contenteditable]')) return
    if (waiting || lastBeat) return
    event.preventDefault()
    advance()
  }

  function choose(choice: Choice) {
    const target = nodes.get(choice.to)
    if (!showActions || !target || !isChoiceAvailable(choice, clues, mix)) return
    moved.current = true
    leavingAdvance.current = false
    setPlayhead((old) => old.visit === visit && old.beatIndex === beatIndex
      ? { id: target.id, beatIndex: 0, visit: visit + 1, clues: awardClues(old.clues, choice.clue, target.clue, target.beats[0]?.clue) }
      : old)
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
    leavingAdvance.current = false
    setPlayhead({ id: story.start, beatIndex: 0, visit: visit + 1, clues: new Set() })
    setManualMix(null)
    setReleased(null)
    setActive(false)
  }

  if (!node || !beat) return <main role="alert">档案无法打开：找不到演出场景。</main>
  const artifact = active ? cueState.artifact : null
  const mixControls = <div className="ra-mix" role="group" aria-label="监听声道">
    {MIXES.map((control) => <button key={control.id} type="button"
      aria-label={control.label} title={control.label} data-mix-control={control.id}
      aria-pressed={mix === control.id} onClick={() => switchMix(control.id)}>{control.short}</button>)}
  </div>
  return <div className="ra-root" data-theme={legacy ? 'rain-archive' : theme} data-node={active ? id : 'intro'} data-mix={mix}
    data-beat={active ? beatIndex : undefined} data-beat-count={active ? node.beats.length : undefined}
    data-gain-db={cueState.gainDb} data-waveform={cueState.inspection ? 'inspect' : 'normal'}
    data-stage-shake={shake || undefined} data-hud-peak={peak || undefined}
    data-beat-hold={holdKey ? (waiting ? 'waiting' : 'ready') : undefined}>
    {legacy
      ? <WeatherWindow weather={active ? cueState.weather : 'clear'} lamp={active ? cueState.lamp : 'amber'} />
      : <ThemeCanvas theme={theme} engine={foley} heartbeat={heartbeat} sound={sound} hold={!!holdMs} />}
    {legacy ? <header className="ra-hud" aria-label="调音台">
      <div className="ra-hud-inner">
        <div className="ra-tape-label">
          <span className={active ? 'ra-reels ra-reels--running' : 'ra-reels'} aria-hidden="true"><i /><i /></span>
          <span><b>{TAPE}</b><small>{active && cueState.gainDb > 0 ? `${mix === 'right' ? 'R' : '监听'} / +${cueState.gainDb} dB` : '白杨里广播 / 原带'}</small></span>
        </div>
        <div className="ra-monitor">
          <Waveforms engine={foley} sound={sound} mix={mix} inspection={cueState.inspection} peak={peak} />
          {mixControls}
        </div>
        <div className="ra-timing">
          <span className="ra-timecode">{clock}</span>
          <span className={'ra-air' + (onAir ? ' ra-air--live' : '')}>
            <i aria-hidden="true" /> <span>{onAir ? 'ON AIR' : `开播 ${number(Math.floor(remaining / 60))}:${number(remaining % 60)}`}</span>
          </span>
        </div>
      </div>
    </header> : <header className="ra-hud ra-thematic-hud" aria-label={profile.label}>
      <div className="ra-hud-inner">
        <div className="ra-hud-id"><b>{profile.label}</b><small>{theme === 'coldwar-dossier' ? 'CW / 窄带' : profile.code}</small></div>
        {theme === 'lantern-pulse' ? <HeartMonitor engine={foley} heartbeat={heartbeat} sound={sound} hold={!!holdMs} />
          : theme === 'coldwar-dossier' ? <Waveforms engine={foley} sound={sound} mix={mix}
            inspection={cueState.inspection} peak={peak} signal="#6CD48E" />
          : <div className="ra-hud-notes">
            <span data-current-witness="">{active ? beat.speaker ?? '记录' : profile.mode}</span>
            {latestClue && <span className="ra-hud-clue" title={clueNames.join('、')}>{latestClue}</span>}
          </div>}
        <div className="ra-timing">
          <span className="ra-timecode">{clock}</span>
          <span className="ra-air"><i aria-hidden="true" />{theme === 'ink-bamboo' && active
            ? <span data-hud-clues="">{clues.size}/{story.clues.length} 矛盾点</span> : status}</span>
        </div>
      </div>
    </header>}
    {!active ? (
      <main className="ra-intro" id="ra-main">
        <div className="ra-intro-copy">
          <div className="ra-kicker"><i /> {legacy ? '白杨里 · 声音档案' : profile.mode}</div>
          <h1 tabIndex={-1} ref={heading}>{story.title}</h1>
          {legacy ? <>
            <p className="ra-intro-period"><time>19:50</time><span aria-hidden="true">→</span><time>20:00</time><span>直播前十分钟</span></p>
            <p className="ra-lead">白杨里那天一滴雨都没下。<br />《声纹志》剧场版</p>
          </> : <>
            {story.meta?.author && <p className="ra-story-credit">{story.meta.author}{story.meta.license && <span> / {story.meta.license}</span>}</p>}
            <p className="ra-lead">{story.meta?.description ?? profile.intro}</p>
          </>}
          <div className="ra-start">
            <button type="button" className="ra-primary" data-start="sound" onClick={() => start(true)}>
              <span aria-hidden="true">▶</span> {legacy ? '开启声音，进入录音室' : '开启声音，开始阅读'}
            </button>
            <button type="button" className="ra-secondary" data-start="silent" onClick={() => start(false)}>静音进入</button>
          </div>
          <p className="ra-caption">{theme === 'lantern-pulse'
            ? '包含惊悚情节与逐步增强的低频心跳。静音也可完整阅读。'
            : '建议戴耳机。静音模式也能调查所有线索。'}</p>
        </div>
        {legacy ? <div className="ra-machine" aria-hidden="true">
          <div className="ra-machine-top"><span>TAPE ARCHIVE / B</span><span>19:50:00</span></div>
          <div className="ra-machine-reels"><i /><i /></div>
          <div className="ra-machine-bottom"><span>{TAPE}</span><span>◫</span></div>
        </div> : <ThemeObject theme={theme} />}
      </main>
    ) : (
      <main className={'ra-play' + (artifact ? ' ra-play--artifact' : '')} id="ra-main">
        <div className="ra-session">
          <span><i /> {legacy ? ending ? '直播记录' : '录音室 / 白杨里' : ending ? profile.ending : profile.session}</span>
          <div className="ra-session-controls">
            {!legacy && requiresMix && mixControls}
            <button type="button" data-audio-toggle="" disabled={busySound}
              onClick={() => void toggleSound(!sound)}>{sound ? '关闭声音' : '开启声音'}</button>
          </div>
        </div>
        <article className="ra-reading" aria-labelledby="ra-scene-title" key={visit} ref={reading} onKeyDown={handleReadingKeys}>
          <div className="ra-scene">
            <div className="ra-kicker"><i /> <time>{clock}</time><span className="ra-kicker-divider" aria-hidden="true">/</span>{legacy ? WEATHER_NAMES[cueState.weather] : profile.caption}</div>
            <h1 id="ra-scene-title" tabIndex={-1} ref={heading}>{node.title}</h1>
            <div className="ra-beat" aria-live="polite" aria-atomic="true">
              <div className="ra-beat-label">
                <b data-speaker="">{beat.speaker ?? '舞台'}</b>
                {beat.mood && <span data-mood="">{beat.mood}</span>}
              </div>
              <p className={'ra-beat-text' + (beat.speaker ? '' : ' ra-beat-direction')} data-beat-text="">{beat.text}</p>
            </div>
            <div className="ra-transport">
              <span className="ra-beat-progress" aria-label={`第 ${beatIndex + 1} 句，共 ${node.beats.length} 句`}>
                {number(beatIndex + 1)} / {number(node.beats.length)}
              </span>
              {!showActions && <button type="button" className="ra-secondary ra-beat-next"
                data-advance="" data-beat-next="" data-next-beat="" aria-disabled={waiting || undefined} onClick={advance}>
                {waiting ? '留白中' : '下一句'} <span aria-hidden="true">{waiting ? '···' : '→'}</span>
              </button>}
            </div>
          </div>
          {artifact && <aside key={artifact.title} className="ra-artifact" aria-labelledby="ra-artifact-title" data-artifact="">
            <div className="ra-artifact-label">{legacy ? '白杨里 · 随带物件' : profile.artifact}</div>
            <h2 id="ra-artifact-title">{artifact.title}</h2>
            {artifact.lines.map((line, i) => <p key={i}>{line}</p>)}
            <div className="ra-paper-ref">{legacy ? TAPE : profile.code}</div>
            {!legacy && <span className="ra-artifact-seal" aria-hidden="true">{profile.seal}</span>}
          </aside>}
          <div className="ra-actions">
            {showActions && (ending ? (
              <div className="ra-ending"><span><i /> {legacy ? '录音完毕' : profile.ending}</span>
                <button className="ra-secondary" type="button" data-restart="" onClick={reset}>{legacy ? '重听这盘带子' : '从头重读'}</button></div>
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
            ))}
          </div>
        </article>
      </main>
    )}
    {notice && <p role="status" className="ra-notice">{notice}</p>}
    <footer className="ra-footer"><span>{legacy ? '白杨里广播 · 声学档案' : 'Ren’Rs Workbench'}</span>
      {active && story.clues.length > 0 && <span data-clue-count={clues.size}>已收录线索 <b>{number(clues.size)} / {number(story.clues.length)}</b></span>}
      <span className="ra-footer-code">{legacy ? 'FIELD RECORDING' : profile.code} <i aria-hidden="true" /></span>
    </footer>
    {!legacy && active && clueNames.length > 0 && <section className="ra-clue-index" aria-label="已收录线索">
      <ul>{clueNames.map((label, index) => <li key={index}>{label}</li>)}</ul>
    </section>}
  </div>
}

import { BEDS, type Bed, type Sound, sounds, synthesize } from './synthesis';
import { HEARTBEATS, heartbeatStrength, isHeartbeat, type Heartbeat } from './themes';

export { HEARTBEATS, isHeartbeat };
export type { Heartbeat };
export type HeartbeatFrame = Readonly<{ kind: Heartbeat; bpm: number; phase: number; strength: number }>;

export type { Bed };
export type Mix = 'stereo' | 'left' | 'right';
export type PerformanceCue = Exclude<Sound, 'tape_hiss' | 'archive_claps'> | 'archive_mix';
type Performance = { cue: PerformanceCue | null; gainDb: number; hold: boolean };
const idlePerformance: Performance = { cue: null, gainDb: 0, hold: false };

// Gentle saturation above ordinary level, bounded even at the +18 dB input setting.
const limiter = Float32Array.from({ length: 4097 }, (_, i) => {
  const value = i / 2048 - 1;
  const magnitude = Math.abs(value);
  return magnitude < .55 ? value : Math.sign(value) * (.55 + .28 * Math.tanh((magnitude - .55) / .28));
});
export type SceneAudio = {
  readonly beds: readonly Bed[];
  readonly cue?: PerformanceCue | undefined;
};

type Waveform = Float32Array<ArrayBuffer>;
type Voice = { source: AudioBufferSourceNode; level: GainNode; startedAt: number };
const FFT_SIZE = 256;
const ARCHIVE_SILENCE_SECONDS = 3;
const MAX_RELEASE = 0.075;

function ramp(param: AudioParam, value: number, at: number, duration = 0.03) {
  const initial = param.value;
  param.cancelScheduledValues(at);
  param.setValueAtTime(initial, at);
  param.linearRampToValueAtTime(value, at + duration);
}

function switchAt(param: AudioParam, value: number, at: number) {
  param.cancelScheduledValues(at);
  param.setValueAtTime(value, at);
}

/**
 * Two explicit mono signal paths driven by Web Audio's clock. The graph is
 * independent of the browser's playback lifecycle so the exact same routing
 * and scheduling can render deterministically in an OfflineAudioContext.
 */
export class FoleyGraph {
  private readonly left;
  private readonly right;
  private readonly analyserL;
  private readonly analyserR;
  private readonly merger;
  private readonly limiterL;
  private readonly limiterR;
  private readonly performanceGateL;
  private readonly performanceGateR;
  private readonly inspection;
  private readonly contactLeft;
  private readonly loopGate;
  private readonly cueIn;
  private readonly rightBed;
  private readonly rightSolo;
  private readonly buffers = new Map<Sound, AudioBuffer>();
  private readonly beds = new Map<Bed, Voice>();
  private readonly voices = new Set<Voice>();
  private readonly performanceVoices = new Set<Voice>();
  private mix: Mix = 'stereo';
  private gainDb = 0;
  private cue: Voice | null = null;
  private scene: SceneAudio | null = null;
  private closed = false;
  private performanceHeld = false;

  constructor(private readonly context: BaseAudioContext) {
    const gain = () => context.createGain();
    this.left = gain();
    this.right = gain();
    this.loopGate = gain();
    this.cueIn = gain();
    this.rightBed = gain();
    this.rightSolo = gain();
    this.merger = context.createChannelMerger(2);
    this.analyserL = context.createAnalyser();
    this.analyserR = context.createAnalyser();
    this.analyserL.fftSize = this.analyserR.fftSize = FFT_SIZE;
    this.rightSolo.gain.value = 0.8;
    this.limiterL = context.createWaveShaper();
    this.limiterR = context.createWaveShaper();
    this.limiterL.curve = this.limiterR.curve = limiter;
    this.performanceGateL = gain();
    this.performanceGateR = gain();
    this.inspection = gain();
    this.contactLeft = gain();
    this.left.connect(this.limiterL).connect(this.performanceGateL).connect(this.analyserL).connect(this.merger, 0, 0);
    this.right.connect(this.limiterR).connect(this.performanceGateR).connect(this.analyserR).connect(this.merger, 0, 1);
    this.loopGate.connect(this.left);
    this.loopGate.connect(this.right);
    this.cueIn.connect(this.left);
    this.cueIn.connect(this.right);
    this.rightBed.connect(this.rightSolo).connect(this.right);
    this.inspection.connect(this.right);
    this.contactLeft.connect(this.left);

    this.merger.connect(context.destination);
  }

  setMix(mix: Mix) {
    if (this.closed) return;
    this.mix = mix;
    const now = this.context.currentTime;
    const monitor = 10 ** (this.gainDb / 20);
    ramp(this.left.gain, mix === 'right' ? 0 : monitor, now);
    ramp(this.right.gain, mix === 'left' ? 0 : monitor, now);
    ramp(this.rightSolo.gain, mix === 'right' ? 1.32 : 0.8, now);
  }

  setScene(scene: SceneAudio | null, fade = true) {
    if (this.closed || this.scene === scene) return;
    const now = this.context.currentTime;
    const leavingArchive = this.scene?.cue === 'archive_mix';
    for (const voice of this.performanceVoices) this.stop(voice, now);
    this.scene = scene;
    if (this.cue) {
      this.stop(this.cue, now);
      this.cue = null;
    }
    const beds = new Set(scene?.beds);
    for (const [kind, voice] of this.beds) {
      if (beds.has(kind)) continue;
      this.beds.delete(kind);
      // A previously gated loop must not leak as the next scene opens its fader.
      if (leavingArchive || !fade) this.stop(voice, now);
      else this.release(voice, now);
    }

    const archive = scene?.cue === 'archive_mix';
    const returnAt = now + ARCHIVE_SILENCE_SECONDS;
    for (const gate of [this.loopGate, this.rightBed]) {
      switchAt(gate.gain, archive ? 0 : 1, now);
      if (archive) {
        // Give the restored room/rain its own gentle fader push after the first claps.
        gate.gain.setValueAtTime(0, returnAt + 0.28);
        gate.gain.linearRampToValueAtTime(1, returnAt + 0.62);
      }
    }

    for (const kind of beds) {
      if (!this.beds.has(kind)) {
        const voice = this.makeVoice(kind, kind === 'projector_r' ? this.rightBed : this.loopGate, true, now);
        this.beds.set(kind, voice);
      }
    }
    if (archive) this.cue = this.makeVoice('archive_claps', this.cueIn, false, returnAt);
    else if (scene?.cue && !this.beds.has(scene.cue as Bed)) {
      this.cue = this.makeVoice(scene.cue, this.routeCue(scene.cue), false, now);
    }
  }


  setPerformance(cue: PerformanceCue | null, gainDb: number, hold: boolean) {
    if (this.closed) return;
    const now = this.context.currentTime;
    this.performanceHeld = hold;
    this.gainDb = Number.isFinite(gainDb) ? Math.max(0, Math.min(18, gainDb)) : 0;
    this.setMix(this.mix);
    // Muting occurs after saturation and before meters, with no decay into the hold.
    switchAt(this.performanceGateL.gain, hold ? 0 : 1, now);
    switchAt(this.performanceGateR.gain, hold ? 0 : 1, now);
    if (hold) {
      for (const voice of this.performanceVoices) this.stop(voice, now);
      return;
    }
    // The pause relay is heard even though the monitored tape bed is paused.
    if (!this.scene?.cue) {
      ramp(this.loopGate.gain, cue === 'tape_pause' ? 0 : 1, now, .025);
      ramp(this.rightBed.gain, cue === 'tape_pause' ? 0 : 1, now, .025);
    }
    if (!cue) return;
    if ((BEDS as readonly string[]).includes(cue) && this.beds.has(cue as Bed)) return;
    const sound = cue === 'archive_mix' ? 'archive_claps' : cue;
    this.performanceVoices.add(this.makeVoice(sound, this.routeCue(sound), false, now));
    if (cue === 'archive_mix') {
      // Live microphones begin to open under the first applause.
      for (const gate of [this.loopGate, this.rightBed]) {
        switchAt(gate.gain, 0, now);
        gate.gain.setValueAtTime(0, now + .28);
        gate.gain.linearRampToValueAtTime(1, now + .62);
      }
    }
  }

  readWaveforms(left: Waveform, right: Waveform) {
    left.fill(0);
    right.fill(0);
    if (this.closed) return;
    this.analyserL.getFloatTimeDomainData(left);
    this.analyserR.getFloatTimeDomainData(right);
  }

  readHeartbeat(): HeartbeatFrame | null {
    if (this.closed || this.performanceHeld) return null;
    for (const [kind, voice] of this.beds) {
      if (!isHeartbeat(kind) || !voice.source.buffer) continue;
      const elapsed = Math.max(0, this.context.currentTime - voice.startedAt);
      // Take the true buffer duration, not the nominal BPM period rounded
      // to a sample, so the picture cannot drift after long playback.
      const period = voice.source.buffer.duration;
      const seconds = elapsed % period;
      return { kind, bpm: HEARTBEATS[kind].bpm, phase: seconds / period, strength: heartbeatStrength(kind, seconds) };
    }
    return null;
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const voice of this.voices) this.stop(voice, this.context.currentTime);
    this.beds.clear();
    this.buffers.clear();
    this.cue = null;
    for (const node of [this.left, this.right, this.rightBed, this.rightSolo, this.loopGate,
      this.cueIn, this.inspection, this.contactLeft, this.limiterL, this.limiterR, this.performanceGateL, this.performanceGateR,
      this.analyserL, this.analyserR, this.merger]) node.disconnect();
  }

  private routeCue(sound: Sound) {
    return sound === 'projector_r' ? this.inspection : sound === 'pot_grain_l' ? this.contactLeft : this.cueIn;
  }

  private makeVoice(kind: Sound, destination: AudioNode, loop: boolean, at: number) {
    let buffer = this.buffers.get(kind);
    if (!buffer) {
      buffer = synthesize(this.context, kind);
      this.buffers.set(kind, buffer);
    }
    const source = this.context.createBufferSource();
    const level = this.context.createGain();
    const voice = { source, level, startedAt: at };
    source.buffer = buffer;
    source.loop = loop;
    level.gain.setValueAtTime(loop ? 0 : sounds[kind].level, at);
    if (loop) level.gain.linearRampToValueAtTime(sounds[kind].level, at + 0.065);
    source.connect(level).connect(destination);
    this.voices.add(voice);
    source.addEventListener('ended', () => {
      this.clearVoice(voice);
      if (this.cue === voice) this.cue = null;
    }, { once: true });
    source.start(at);
    return voice;
  }

  private clearVoice(voice: Voice) {
    this.voices.delete(voice);
    this.performanceVoices.delete(voice);
    voice.source.disconnect();
    voice.level.disconnect();
  }

  private stop(voice: Voice, now: number) {
    // Disconnect immediately even when context time is suspended.
    voice.source.stop(now);
    this.clearVoice(voice);
  }

  private release(voice: Voice, now: number) {
    ramp(voice.level.gain, 0, now, MAX_RELEASE - 0.005);
    voice.source.stop(now + MAX_RELEASE);
  }
}

/** Lazy, gesture-driven browser playback. No singleton or global audio state. */
export class Foley {
  private context: AudioContext | null = null;
  private graph: FoleyGraph | null = null;
  private scene: SceneAudio | null = null;
  private mix: Mix = 'stereo';
  private audible = false;
  private disposed = false;
  private wanted = false;
  private performance = idlePerformance;

  async enable(): Promise<void> {
    if (this.disposed) throw new Error('Playback has already been disposed.');
    this.wanted = true;
    if (!this.context) {
      if (typeof globalThis.AudioContext !== 'function') throw new Error('Web Audio is unavailable.');
      const context = new AudioContext();
      this.context = context;
      this.graph = new FoleyGraph(context);
      this.graph.setMix(this.mix);
      this.graph.setScene(this.scene);
      this.graph.setPerformance(this.performance.cue, this.performance.gainDb, this.performance.hold);
    }
    await this.context.resume();
    this.audible = this.wanted;
  }

  async mute(): Promise<void> {
    this.wanted = this.audible = false;
    if (this.context && this.context.state !== 'closed') await this.context.suspend();
  }

  setMix(mix: Mix) {
    this.mix = mix;
    this.graph?.setMix(mix);
  }

  setScene(scene: SceneAudio | null) {
    this.scene = scene;
    this.graph?.setScene(scene, this.context?.state === 'running');
  }

  setPerformance(cue: PerformanceCue | null, gainDb: number, hold: boolean) {
    this.performance = { cue, gainDb, hold };
    this.graph?.setPerformance(cue, gainDb, hold);
  }

  readWaveforms(left: Waveform, right: Waveform) {
    if (this.audible && this.context?.state === 'running' && this.graph) this.graph.readWaveforms(left, right);
    else {
      left.fill(0);
      right.fill(0);
    }
  }

  readHeartbeat(): HeartbeatFrame | null {
    return this.audible && this.context?.state === 'running' ? this.graph?.readHeartbeat() ?? null : null;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.wanted = this.audible = false;
    this.graph?.dispose();
    this.graph = null;
    const context = this.context;
    this.context = null;
    if (context && context.state !== 'closed') await context.close();
  }
}

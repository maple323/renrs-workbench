import { type Bed, type Sound, sounds, synthesize } from './synthesis';

export type { Bed };
export type Mix = 'stereo' | 'left' | 'right';
export type SceneAudio = {
  readonly beds: readonly Bed[];
  readonly cue?: 'pot_thunder' | 'archive_mix' | undefined;
};

type Waveform = Float32Array<ArrayBuffer>;
type Voice = { source: AudioBufferSourceNode; level: GainNode };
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
  private readonly loopGate;
  private readonly cueIn;
  private readonly rightBed;
  private readonly rightSolo;
  private readonly buffers = new Map<Sound, AudioBuffer>();
  private readonly beds = new Map<Bed, Voice>();
  private readonly voices = new Set<Voice>();
  private cue: Voice | null = null;
  private scene: SceneAudio | null = null;
  private closed = false;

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
    this.left.connect(this.analyserL).connect(this.merger, 0, 0);
    this.right.connect(this.analyserR).connect(this.merger, 0, 1);
    this.loopGate.connect(this.left);
    this.loopGate.connect(this.right);
    this.cueIn.connect(this.left);
    this.cueIn.connect(this.right);
    this.rightBed.connect(this.rightSolo).connect(this.right);

    this.merger.connect(context.destination);
  }

  setMix(mix: Mix) {
    if (this.closed) return;
    const now = this.context.currentTime;
    ramp(this.left.gain, mix === 'right' ? 0 : 1, now);
    ramp(this.right.gain, mix === 'left' ? 0 : 1, now);
    ramp(this.rightSolo.gain, mix === 'right' ? 1.32 : 0.8, now);
  }

  setScene(scene: SceneAudio | null) {
    if (this.closed || this.scene === scene) return;
    const now = this.context.currentTime;
    const leavingArchive = this.scene?.cue === 'archive_mix';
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
      if (leavingArchive) this.stop(voice, now);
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
    if (scene?.cue === 'pot_thunder') this.cue = this.makeVoice('pot_thunder', this.cueIn, false, now);
    if (archive) this.cue = this.makeVoice('archive_claps', this.cueIn, false, returnAt);
  }

  readWaveforms(left: Waveform, right: Waveform) {
    left.fill(0);
    right.fill(0);
    if (this.closed) return;
    this.analyserL.getFloatTimeDomainData(left);
    this.analyserR.getFloatTimeDomainData(right);
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const voice of this.voices) this.stop(voice, this.context.currentTime);
    this.beds.clear();
    this.buffers.clear();
    this.cue = null;
    for (const node of [this.left, this.right, this.rightBed, this.rightSolo, this.loopGate,
      this.cueIn, this.analyserL, this.analyserR, this.merger]) node.disconnect();
  }

  private makeVoice(kind: Sound, destination: AudioNode, loop: boolean, at: number) {
    let buffer = this.buffers.get(kind);
    if (!buffer) {
      buffer = synthesize(this.context, kind);
      this.buffers.set(kind, buffer);
    }
    const source = this.context.createBufferSource();
    const level = this.context.createGain();
    const voice = { source, level };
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
    this.graph?.setScene(scene);
  }

  readWaveforms(left: Waveform, right: Waveform) {
    if (this.audible && this.context?.state === 'running' && this.graph) this.graph.readWaveforms(left, right);
    else {
      left.fill(0);
      right.fill(0);
    }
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

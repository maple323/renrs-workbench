import { Foley, FoleyGraph, HEARTBEATS, type Heartbeat, type Mix, type SceneAudio } from '../src/index';
import { BEDS, synthesize } from '../src/synthesis';
import { THEME_CUES } from '../src/themes';

function ensure(condition: boolean, description: string) {
  if (!condition) throw new Error(description);
}

function rms(buffer: AudioBuffer, channel: number, start: number, end: number) {
  const data = buffer.getChannelData(channel);
  const first = Math.floor(buffer.sampleRate * start);
  const last = Math.floor(buffer.sampleRate * end);
  let sum = 0;
  for (let i = first; i < last; i++) sum += data[i]! ** 2;
  return Math.sqrt(sum / (last - first));
}

async function render(scene: SceneAudio, mix: Mix, seconds: number, interrupt?: { at: number; scene: SceneAudio }) {
  const rate = 16000;
  const context = new OfflineAudioContext(2, seconds * rate, rate);
  const graph = new FoleyGraph(context);
  graph.setMix(mix);
  graph.setScene(scene);
  const changed = interrupt && context.suspend(interrupt.at).then(async () => {
    graph.setScene(interrupt.scene);
    await context.resume();
  });
  const buffer = await context.startRendering();
  if (changed) await changed;
  graph.dispose();
  return buffer;
}

export async function verifyFoley(): Promise<string[]> {
  const passed: string[] = [];
  const tape = { beds: ['tape_hiss'] } as const;
  const archive = { beds: ['tape_hiss', 'mung_rain'], cue: 'archive_mix' } as const;

  const dormant = new Foley();
  const a = new Float32Array(256).fill(1);
  const b = new Float32Array(256).fill(1);
  dormant.readWaveforms(a, b);
  ensure(a.every((n) => n === 0) && b.every((n) => n === 0), 'lazy Foley must return flat meters without opening a device');
  ensure(dormant.readHeartbeat() === null, 'muted Foley must not report a live heartbeat');
  await dormant.dispose();
  passed.push('lazy startup and silent meters');

  const projector = await render({ beds: ['projector_r'] }, 'stereo', 1);
  ensure(rms(projector, 0, 0, 1) === 0, 'projector must emit no samples on left');
  ensure(rms(projector, 1, 0.15, 0.95) > 0.002, 'projector must emit mechanical pulses on right');
  passed.push('right-only projector output');

  const mutedLeft = await render({ beds: ['projector_r'] }, 'left', 1);
  ensure(rms(mutedLeft, 1, 0.10, 1) === 0, 'left isolation must disconnect audible projector output');
  const soloRight = await render({ beds: ['projector_r'] }, 'right', 1);
  ensure(rms(soloRight, 1, 0.15, 0.95) > rms(projector, 1, 0.15, 0.95) * 1.4, 'right solo should lift the recording detail');
  const stereoTape = await render(tape, 'right', 1);
  ensure(rms(stereoTape, 0, 0.10, 1) === 0 && rms(stereoTape, 1, 0.10, 1) > 0.008, 'right isolation must meter only right channel');
  passed.push('both solo switches and projector presence lift');

  const archiveOut = await render(archive, 'stereo', 5);
  for (const channel of [0, 1]) {
    ensure(rms(archiveOut, channel, 0, 3) === 0, 'the archive requires three seconds of sample-exact silence');
    ensure(rms(archiveOut, channel, 3.02, 3.28) > 0.001, 'claps must precede the return of the room tone');
    ensure(rms(archiveOut, channel, 4.2, 4.9) > 0.018, 'archive ambient faders must come back after the claps');
  }
  passed.push('archive silence, applause and ambience ordering');

  const navigated = await render(archive, 'stereo', 5, { at: 1, scene: { beds: [] } });
  ensure(rms(navigated, 1, 0, 5) === 0, 'leaving archive early must cancel pending clap and ambience');
  const dryThunder = await render({ beds: [], cue: 'pot_thunder' }, 'stereo', 4);
  ensure(rms(dryThunder, 0, 0.02, 0.2) > 0.05 && rms(dryThunder, 1, 3, 4) === 0, 'thunder must decay and end');
  passed.push('cue cancellation and thunder decay');

  const beatContext = new OfflineAudioContext(2, 16000 * 5, 16000);
  const beatGraph = new FoleyGraph(beatContext);
  beatGraph.setScene({ beds: ['tape_hiss', 'mung_rain'] });
  beatGraph.setPerformance(null, 0, true);
  const showClaps = beatContext.suspend(3).then(async () => {
    beatGraph.setPerformance('archive_mix', 0, false);
    await beatContext.resume();
  });
  const showThunder = beatContext.suspend(3.65).then(async () => {
    beatGraph.setPerformance('pot_thunder', 0, false);
    await beatContext.resume();
  });
  const beatAudio = await beatContext.startRendering();
  await Promise.all([showClaps, showThunder]);
  beatGraph.dispose();
  ensure(rms(beatAudio, 0, 0, 3) === 0 && rms(beatAudio, 1, 0, 3) === 0, 'VN hold must mute active beds sample-exactly');
  ensure(rms(beatAudio, 0, 3.02, 3.26) > .001, 'advancing out of held beat begins live applause');
  ensure(rms(beatAudio, 0, 3.68, 3.82) > rms(beatAudio, 0, 3.02, 3.26) * 2, 'later beat layers metal thunder on the live mix');
  passed.push('VN true silence then playback, applause, and live thunder');

  const leftContext = new OfflineAudioContext(2, 16000, 16000);
  const leftGraph = new FoleyGraph(leftContext);
  leftGraph.setScene({ beds: [] });
  leftGraph.setPerformance('pot_grain_l', 0, false);
  const leftOnly = await leftContext.startRendering();
  leftGraph.dispose();
  ensure(rms(leftOnly, 0, .06, .9) > .003 && rms(leftOnly, 1, 0, 1) === 0, 'rolling grain is hard-left, separate from the right projector');
  const gainContext = new OfflineAudioContext(2, 16000, 16000);
  const gainGraph = new FoleyGraph(gainContext);
  gainGraph.setMix('right');
  gainGraph.setScene(tape);
  gainGraph.setPerformance(null, 18, false);
  const lifted = await gainContext.startRendering();
  gainGraph.dispose();
  ensure(rms(lifted, 0, .1, 1) === 0 && rms(lifted, 1, .1, 1) > rms(stereoTape, 1, .1, 1) * 7.2, '+18 dB should be signal gain, not just a label');
  ensure(lifted.getChannelData(1).every((sample) => Math.abs(sample) <= .84), 'monitor output remains limited under inspection gain');
  passed.push('hard-left grain and real safe +18 dB monitor gain');

  for (const [kind, pulse] of Object.entries(HEARTBEATS) as [Heartbeat, (typeof HEARTBEATS)[Heartbeat]][]) {
    const buffer = await render({ beds: [kind] }, 'stereo', 2);
    const period = Math.floor(buffer.sampleRate * 60 / pulse.bpm) / buffer.sampleRate;
    const first = period + .007;
    const second = period + pulse.split + .007;
    const tail = period * 2 - .08;
    const firstLevel = rms(buffer, 0, first, first + .03);
    const secondLevel = rms(buffer, 0, second, second + .03);
    ensure(firstLevel > .04 && secondLevel > .03, kind + ' must produce both audible thumps on schedule');
    ensure(rms(buffer, 0, tail, tail + .03) < secondLevel * .42, kind + ' must decay between cycles');
  }

  const phaseContext = new OfflineAudioContext(2, 16000, 16000);
  const phaseGraph = new FoleyGraph(phaseContext);
  phaseGraph.setScene({ beds: ['heartbeat_low'] });
  const firstFrame = phaseContext.suspend(.15).then(async () => {
    const beat = phaseGraph.readHeartbeat();
    const period = Math.floor(16000 * 60 / HEARTBEATS.heartbeat_low.bpm) / 16000;
    ensure(beat?.kind === 'heartbeat_low' && beat.bpm === 62 && Math.abs(beat.phase - phaseContext.currentTime / period) < .00001, 'HUD phase follows the actual WebAudio clock');
    await phaseContext.resume();
  });
  const changeFrame = phaseContext.suspend(.4).then(async () => {
    phaseGraph.setScene({ beds: ['heartbeat_frantic'] });
    const beat = phaseGraph.readHeartbeat();
    ensure(beat?.kind === 'heartbeat_frantic' && beat.bpm === 135 && beat.phase === 0, 'HUD reanchors on a new audio tier');
    phaseGraph.setPerformance(null, 0, true);
    ensure(phaseGraph.readHeartbeat() === null, 'held audio suppresses a live heartbeat reading');
    await phaseContext.resume();
  });
  // Surface assertion failures directly instead of leaving the renderer suspended.
  await Promise.all([phaseContext.startRendering(), firstFrame, changeFrame]);
  phaseGraph.dispose();

  for (const sampleRate of [16000, 44100, 48000, 96000]) {
    const context = new OfflineAudioContext(2, sampleRate, sampleRate);
    for (const name of [...BEDS, ...THEME_CUES, 'pot_thunder', 'archive_claps', 'glass_impact', 'tape_rewind', 'tape_pause', 'line_ring', 'city_rain', 'pot_grain_l'] as const) {
      const samples = synthesize(context, name).getChannelData(0);
      let level = 0;
      for (const sample of samples) {
        ensure(Number.isFinite(sample) && Math.abs(sample) <= 1, name + ' must remain finite and normalized');
        level += sample ** 2;
      }
      ensure(Math.sqrt(level / samples.length) > 0.003, name + ' buffer must be audible');
    }
  }
  passed.push('all 22 buffers at four sample rates, three stereo lub-dub profiles, and audio-clock HUD synchronization');
  return passed;
}

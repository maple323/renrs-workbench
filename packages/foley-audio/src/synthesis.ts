import { type ThemeSound, THEME_BEDS, isThemeSound, renderTheme, themeSounds } from './themes';

export const BEDS = ['tape_hiss', 'mung_rain', 'projector_r', ...THEME_BEDS] as const;
export type Bed = (typeof BEDS)[number];
export type Sound = Bed | ThemeSound | 'pot_thunder' | 'archive_claps' | 'glass_impact' | 'tape_rewind' | 'tape_pause' | 'line_ring' | 'city_rain' | 'pot_grain_l';

export const sounds: Record<Sound, { duration: number; level: number }> = {
  ...themeSounds,
  tape_hiss: { duration: 5.731, level: 0.105 },
  mung_rain: { duration: 7.117, level: 0.29 },
  projector_r: { duration: 3.875, level: 0.34 },
  pot_thunder: { duration: 2.75, level: 0.49 },
  archive_claps: { duration: 2.36, level: 0.37 },
  glass_impact: { duration: 0.66, level: 0.46 },
  tape_rewind: { duration: 0.82, level: 0.18 },
  tape_pause: { duration: 0.23, level: 0.18 },
  line_ring: { duration: 1.58, level: 0.16 },
  city_rain: { duration: 7.32, level: 0.38 },
  pot_grain_l: { duration: 1.15, level: 0.29 },
};

const tau = 2 * Math.PI;

function noise(seed: number) {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0x80000000 - 1;
  };
}

function loopSeam(out: Float32Array, width: number) {
  // A very short taper prevents an artificial click at either loop boundary.
  for (let i = 0; i < width; i++) {
    const a = i / Math.max(1, width - 1);
    const j = out.length - width + i;
    out[i] = a * out[i]!;
    out[j] = (1 - a) * out[j]!;
  }
}

export function synthesize(context: BaseAudioContext, kind: Sound): AudioBuffer {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.floor(rate * sounds[kind].duration), rate);
  const out = buffer.getChannelData(0);
  if (isThemeSound(kind)) {
    renderTheme(out, rate, kind);
    normalize(out);
    return buffer;
  }
  const seeds: Record<Exclude<Sound, ThemeSound>, number> = {
    tape_hiss: 1500, mung_rain: 42923, projector_r: 41059, pot_thunder: 8291, archive_claps: 9803,
    glass_impact: 84323, tape_rewind: 5227, tape_pause: 679, line_ring: 731, city_rain: 4052, pot_grain_l: 1207,
  };
  const random = noise(seeds[kind]);
  let low = 0;
  let middle = 0;
  if (kind === 'tape_hiss') {
    const a = 1 - Math.exp(-tau * 420 / rate);
    const b = 1 - Math.exp(-tau * 7100 / rate);
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      const sample = random();
      low += a * (sample - low);
      middle += b * (sample - middle);
      const scrape = 0.78 + 0.16 * Math.sin(tau * 1.8 * t) + 0.06 * Math.sin(tau * 7.3 * t);
      const motor = Math.sin(tau * 54 * t + 0.15 * Math.sin(tau * 0.6 * t)) + 0.22 * Math.sin(tau * 108 * t);
      out[i] = (middle - low) * 0.64 * scrape + motor * 0.048;
    }
    loopSeam(out, Math.floor(rate * 0.009));
  } else if (kind === 'mung_rain') {
    const a = 1 - Math.exp(-tau * 580 / rate);
    const b = 1 - Math.exp(-tau * 4150 / rate);
    let grain = 0;
    let decay = 0.995;
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      const sample = random();
      low += a * (sample - low);
      middle += b * (sample - middle);
      const roll = 0.57 + 0.29 * Math.sin(tau * 0.82 * t) + 0.1 * Math.sin(tau * 1.73 * t);
      if (random() < 2 * (76 + 125 * roll) / rate - 1) {
        grain += (0.45 + random() * 0.27) * (0.45 + 0.65 * roll);
        decay = Math.exp(-(115 + 46 * random()) / rate);
      }
      grain *= decay;
      out[i] = (middle - low) * (0.25 + 0.25 * roll + Math.min(1, grain) * 0.78)
        + 0.17 * grain * Math.sin(tau * 860 * t);
    }
    loopSeam(out, Math.floor(rate * 0.014));
  } else if (kind === 'projector_r') {
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      const pulse = (t + 0.0013 * Math.sin(tau * 1.12 * t)) * 24;
      const phase = Math.max(0, (pulse - Math.floor(pulse)) / 24);
      const transient = Math.min(1, 3200 * phase) * Math.exp(-phase * 425);
      const tooth = Math.sin(tau * phase * 1070) * 0.56 + Math.sin(tau * phase * 1730) * 0.19 + random() * 0.42;
      out[i] = tooth * transient * (Math.floor(pulse) % 4 === 0 ? 1 : 0.72)
        + 0.035 * Math.sin(tau * 72 * t);
    }
    loopSeam(out, Math.floor(rate * 0.004));
  } else if (kind === 'pot_thunder') {
    const a = 1 - Math.exp(-tau * 195 / rate);
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      const q = t - 0.064;
      const sample = random();
      low += a * (sample - low);
      const head = Math.min(1, 620 * t);
      const lowRing = (0.38 * Math.sin(tau * 64.1 * t) + 0.20 * Math.sin(tau * 98.6 * t)) * Math.exp(-t * 2.9);
      const rim = (0.18 * Math.sin(tau * 421 * t) + 0.14 * Math.sin(tau * 719 * t)) * Math.exp(-t * 13);
      const secondHit = q < 0 ? 0 : 0.32 * Math.min(1, 700 * q) * Math.exp(-q * 18) * Math.sin(tau * 283.7 * q);
      out[i] = (head * (lowRing + rim + 0.26 * sample * Math.exp(-t * 40) + 0.48 * low * Math.exp(-t * 3.8)) + secondHit)
        * Math.min(1, (out.length - i - 1) / (rate * 0.026));
    }
  } else if (kind === 'archive_claps') {
    // A few early hands, then a crowd. Small reflections widen the apparent room
    // without shipping a recording or an impulse-response asset.
    for (let k = 0; k < 51; k++) {
      const when = k < 7 ? k * 0.047 + (random() + 1) * 0.018 : 0.22 + ((random() + 1) / 2) ** 1.45 * 1.76;
      const start = Math.floor(when * rate);
      const level = (k < 7 ? 0.22 : 0.076) * (0.87 + 0.28 * random()) * Math.max(0.22, 1 - when * 0.34);
      const count = Math.floor(0.092 * rate);
      const reflect = start + Math.round((0.028 + random() * 0.006) * rate);
      let filter = 0;
      for (let i = 0; i < count; i++) {
        const t = i / rate;
        const sample = random();
        filter += 0.16 * (sample - filter);
        const click = (sample * 0.48 + filter + 0.16 * Math.sin(tau * 530 * t)) * Math.min(1, t * 1450) * Math.exp(-t * 83) * level;
        out[start + i] = out[start + i]! + click;
        out[reflect + i] = out[reflect + i]! + click * 0.25;
      }
    }
  } else {
    let slowGrain = 0;
    let metal = 0, paper = 0;
    const lowPass = 1 - Math.exp(-tau * 350 / rate);
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      const sample = random();
      slowGrain += lowPass * (sample - slowGrain);
      const finish = Math.min(1, (out.length - i - 1) / (rate * 0.045));
      let value = 0;
      switch (kind) {
        case 'glass_impact':
          value = Math.min(1, 1800 * t) * (
            (slowGrain * 1.4 + sample * 0.55) * Math.exp(-80 * t)
            + (0.52 * Math.sin(tau * 183 * t) + 0.21 * Math.sin(tau * 337 * t)) * Math.exp(-18 * t)
            + (0.1 * Math.sin(tau * 903 * t) + 0.08 * Math.sin(tau * 1267 * t)) * Math.exp(-7 * t));
          break;
        case 'tape_rewind':
          value = Math.min(1, t * 65) * Math.min(1, (0.82 - t) * 18) * (
            .35 * Math.sin(tau * (180 * t + 400 * t * t - 230 * t * t * t))
            + .12 * Math.sin(tau * (430 * t + 580 * t * t))
            + (sample - slowGrain) * .29 * (.8 + .2 * Math.sin(tau * 24 * t)));
          break;
        case 'tape_pause':
          value = Math.min(1, 2300 * t) * Math.exp(-95 * t) *
            (sample * .57 + Math.sin(tau * 430 * t) * .63);
          break;
        case 'line_ring': {
          const phase = t % 0.55;
          const ring = Math.min(1, phase * 110) * Math.max(0, Math.min(1, (0.35 - phase) * 90));
          value = ring * (.33 * Math.sin(tau * 440 * t) + .33 * Math.sin(tau * 480 * t));
          break;
        }
        case 'pot_grain_l': {
          const roll = 3.2 * t + 4.1 * t * t;
          const pulse = Math.exp(-(roll - Math.floor(roll)) * 23);
          const cling = .62 * Math.sin(tau * (655 * t + 142 * Math.sin(t * 1.2))) + .22 * sample;
          value = Math.min(1, t * 1400) * Math.exp(-t * 2.1) * (.18 * (sample - slowGrain) + pulse * cling);
          break;
        }
        case 'city_rain': {
          const arrival = Math.min(1, t * .53);
          metal = (metal + (sample < -.994 ? .3 : 0)) * Math.exp(-88 / rate);
          paper = (paper + (sample > .996 ? .24 : 0)) * Math.exp(-37 / rate);
          value = arrival * (metal * Math.sin(tau * 1241 * t) + .65 * paper * (sample - slowGrain)
              + (.27 + .17 * Math.sin(tau * .53 * t) ** 4) * (sample - slowGrain) + slowGrain * .33);
          break;
        }
      }
      out[i] = value * finish;
    }
  }
  normalize(out);
  return buffer;
}

function normalize(out: Float32Array) {
  let peak = 1;
  for (const sample of out) peak = Math.max(peak, Math.abs(sample));
  if (peak > 1) {
    for (let i = 0; i < out.length; i++) out[i] = out[i]! / peak;
  }
}

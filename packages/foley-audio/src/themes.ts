const tau = 2 * Math.PI;

export const HEARTBEATS = {
  heartbeat_low: { bpm: 62, split: 0.19, intensity: 0.57 },
  heartbeat_mid: { bpm: 93, split: 0.15, intensity: 0.76 },
  heartbeat_frantic: { bpm: 135, split: 0.116, intensity: 1 },
} as const;

export type Heartbeat = keyof typeof HEARTBEATS;
export function isHeartbeat(sound: string): sound is Heartbeat {
  return Object.hasOwn(HEARTBEATS, sound);
}

export const THEME_BEDS = [
  'bamboo_wind', 'bamboo_room', 'lantern_hum', 'room_hum',
  'heartbeat_low', 'heartbeat_mid', 'heartbeat_frantic',
] as const;
export const THEME_CUES = ['wood_clapper', 'floor_creak', 'teletype_click', 'paper_flip'] as const;
type ThemeBed = (typeof THEME_BEDS)[number];
type ThemeCue = (typeof THEME_CUES)[number];
export type ThemeSound = ThemeBed | ThemeCue;

export const themeSounds = {
  bamboo_wind: { duration: 8.5, level: 0.35 },
  bamboo_room: { duration: 9.2, level: 0.15 },
  lantern_hum: { duration: 4.8, level: 0.13 },
  room_hum: { duration: 4, level: 0.16 },
  heartbeat_low: { duration: 60 / HEARTBEATS.heartbeat_low.bpm, level: 0.24 },
  heartbeat_mid: { duration: 60 / HEARTBEATS.heartbeat_mid.bpm, level: 0.35 },
  heartbeat_frantic: { duration: 60 / HEARTBEATS.heartbeat_frantic.bpm, level: 0.47 },
  wood_clapper: { duration: 0.42, level: 0.32 },
  floor_creak: { duration: 0.79, level: 0.32 },
  teletype_click: { duration: 1.38, level: 0.24 },
  paper_flip: { duration: 0.58, level: 0.29 },
} as const satisfies Record<ThemeSound, { duration: number; level: number }>;

export function isThemeSound(sound: string): sound is ThemeSound {
  return Object.hasOwn(themeSounds, sound);
}

const seeds: Record<ThemeSound, number> = {
  bamboo_wind: 12277, bamboo_room: 3527, lantern_hum: 4273, room_hum: 9887,
  heartbeat_low: 2717, heartbeat_mid: 5863, heartbeat_frantic: 6607,
  wood_clapper: 7481, floor_creak: 9221, teletype_click: 3324, paper_flip: 3143,
};

function noise(seed: number) {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0x80000000 - 1;
  };
}

function thumpEnvelope(t: number, decay: number): number {
  return t <= 0 ? 0 : Math.min(1, t * 180) * Math.exp(-decay * t);
}

export function heartbeatStrength(kind: Heartbeat, seconds: number): number {
  const { split, intensity } = HEARTBEATS[kind];
  return intensity * Math.min(1, thumpEnvelope(seconds, 19) + .7 * thumpEnvelope(seconds - split, 25));
}

function thump(t: number, pitch: number, decay: number, grain: number): number {
  if (t <= 0) return 0;
  const bend = pitch * t + 12 * (1 - Math.exp(-32 * t)) / 32;
  return thumpEnvelope(t, decay) * (
    Math.sin(tau * bend) * .76 + Math.sin(tau * bend * 1.94) * .16 + grain * .12
  );
}

export function renderTheme(out: Float32Array, rate: number, kind: ThemeSound) {
  const rand = noise(seeds[kind]);
  const speed = 1 / rate;
  const lowCoefficient = 1 - Math.exp(-tau * 91 * speed);
  const bodyCoefficient = 1 - Math.exp(-tau * 525 * speed);
  const airCoefficient = 1 - Math.exp(-tau * 2750 * speed);
  const time = out.length * speed;
  const loop = (THEME_BEDS as readonly string[]).includes(kind);
  const pulse = isHeartbeat(kind) ? HEARTBEATS[kind] : null;
  let low = 0;
  let body = 0;
  let air = 0;
  let chatter = 0;
  // Asymmetrical tap pairs reproduce a print head and its return chatter.
  const impacts = [0.014, .098, .164, .337, .504, .584, .73, .987, 1.095, 1.16];
  let impact = -1;

  for (let i = 0; i < out.length; i++) {
    const t = i * speed;
    const n = rand();
    low += lowCoefficient * (n - low);
    body += bodyCoefficient * (n - body);
    air += airCoefficient * (n - air);
    const mid = body - low;
    const hiss = air - body;
    let value = 0;

    if (pulse) {
      // Cloth/wood muffling: most energy sits in a sinuous fundamental and its first overtone.
      value = thump(t, 52 + pulse.intensity * 10, 19, low * 6)
        + .7 * thump(t - pulse.split, 68 + pulse.intensity * 10, 25, low * 4);
    } else {
      switch (kind) {
        case 'bamboo_wind': {
          const wave = .50 + .27 * Math.sin(tau * t / time - .7) + .17 * Math.sin(tau * t / time * 3 + .9);
          const flutter = .64 + .36 * Math.sin(tau * (t * 2.6 + .032 * Math.sin(t * 5.2))) ** 4;
          value = (1.3 * low + .67 * mid + hiss * wave * flutter) * wave;
          break;
        }
        case 'bamboo_room': {
          const insect = Math.max(0, Math.sin(tau * t / time * 2 - 2)) ** 9
            * (.4 + .6 * Math.sin(tau * 17 * t) ** 2);
          value = low * 1.4 + mid * .48 + hiss * .17
            + .02 * Math.sin(tau * (1726 * t + 6 * Math.sin(t * 2))) * insect;
          break;
        }
        case 'lantern_hum': {
          const breath = .74 + .13 * Math.sin(tau * t / time) + .09 * Math.sin(tau * t * 1.25);
          value = breath * (.32 * Math.sin(tau * 45 * t) + .1 * Math.sin(tau * 90 * t) + .82 * low + .16 * mid);
          break;
        }
        case 'room_hum': {
          const ballast = .82 + .18 * Math.sin(tau * t / time * 3);
          value = .31 * Math.sin(tau * 50 * t) + .48 * Math.sin(tau * 100 * t) * ballast
            + .09 * Math.sin(tau * 200 * t) + .23 * mid;
          break;
        }
        case 'wood_clapper':
          value = Math.min(1, 2600 * t) * (
            (.89 * Math.sin(tau * 464 * t) + .37 * Math.sin(tau * 778 * t)) * Math.exp(-t * 33)
            + (.34 * Math.sin(tau * 1251 * t) + .55 * hiss) * Math.exp(-t * 105)
          );
          break;
        case 'floor_creak': {
          const swell = Math.sin(Math.PI * t / time) ** 2;
          const grain = .6 + .4 * Math.sin(tau * (t * 25 + 11 * t * t)) ** 2;
          const drift = 114 * t + 97 * t * t - 72 * t ** 3;
          value = swell * grain * (.47 * Math.sin(tau * drift) + .22 * Math.sin(tau * drift * 2.63)
            + .18 * Math.sin(tau * drift * 4.28 + mid * 1.3) + .8 * mid);
          break;
        }
        case 'teletype_click': {
          const next = impacts[impact + 1];
          if (next !== undefined && next <= t) impact++;
          if (impact < 0) break;
          const p = t - impacts[impact]!;
          const weight = impact % 4 === 0 ? 1 : .76;
          const bounce = p > .013 ? (p - .013) * Math.exp(-(p - .013) * 290) * 238 : 0;
          value = weight * (
            (n * .39 + .44 * Math.sin(tau * 1646 * p) + .23 * Math.sin(tau * 2897 * p))
              * Math.min(1, p * 2300) * Math.exp(-p * 155)
            + bounce * (.34 * n + .24 * Math.sin(tau * 930 * p))
          );
          break;
        }
        case 'paper_flip': {
          const envelope = .71 * Math.exp(-((t - .12) ** 2) * 158) + .54 * Math.exp(-((t - .31) ** 2) * 182);
          chatter = Math.max(chatter * .989, Math.abs(n) > .985 ? Math.abs(n) * .83 : 0);
          value = Math.min(1, t * 56) * envelope * (hiss * (1.45 + .95 * chatter) + .72 * mid + .16 * n);
          break;
        }
      }
    }
    // Suppress discontinuities between loop copies and taper cue tails.
    const attack = Math.min(1, t / (pulse ? .003 : loop ? .016 : .002));
    const release = Math.min(1, (out.length - i - 1) * speed / (pulse ? .058 : loop ? .016 : .024));
    out[i] = value * attack * release;
  }
}

import { z } from 'zod';

const Id = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
const written = (max: number) => z.string().max(max).refine((value) => value.trim().length > 0, 'Expected nonblank text');
const Title = written(200);
const Paragraph = written(2400);
const Clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/);
const MAX_DECLARED_CLUES = 16;

export const ChoiceSchema = z.strictObject({
  label: Title,
  to: Id,
  clue: Id.optional(),
  requiresClues: z.array(Id).max(MAX_DECLARED_CLUES).optional(),
  requiresMix: z.literal('right').optional(),
});
const Weather = z.enum(['clear', 'drizzle', 'storm']);
const Lamp = z.enum(['off', 'amber', 'rise', 'galaxy']);
const ArtifactSchema = z.strictObject({ title: Title, lines: z.array(Paragraph).min(1).max(12) });

export const ThemeSchema = z.enum(['ink-bamboo', 'lantern-pulse', 'coldwar-dossier']);
const AudioBed = z.enum([
  'tape_hiss', 'mung_rain', 'projector_r', 'bamboo_wind', 'bamboo_room', 'lantern_hum',
  'heartbeat_low', 'heartbeat_mid', 'heartbeat_frantic', 'room_hum',
]);
const AudioCue = z.enum([
  'glass_impact', 'tape_rewind', 'tape_pause', 'mung_rain', 'projector_r', 'pot_thunder',
  'line_ring', 'city_rain', 'archive_mix', 'pot_grain_l',
  'bamboo_wind', 'wood_clapper', 'floor_creak', 'teletype_click', 'paper_flip',
]);
const StoryMeta = z.strictObject({
  id: Id.optional(),
  author: Title.optional(),
  source: z.url({ protocol: /^https?$/ }).max(2048).optional(),
  license: Title.optional(),
  description: Paragraph.optional(),
  clueLabels: z.record(Id, Title).optional(),
});

export const BeatSchema = z.strictObject({
  speaker: Title.nullable(),
  mood: Title.nullable(),
  sfx: AudioCue.nullable(),
  clue: Id.optional(),
  hud: z.strictObject({
    waveform: z.enum(['inspect', 'normal']).optional(),
    mix: z.enum(['right', 'stereo']).optional(),
    gainDb: z.union([z.literal(0), z.literal(6), z.literal(18)]).optional(),
    meter: z.literal('peak').optional(),
    onAir: z.literal(true).optional(),
    shake: z.literal(true).optional(),
  }).nullable(),
  artifact: ArtifactSchema.nullable(),
  text: Paragraph,
  holdMs: z.union([z.literal(3000), z.literal(5000)]).optional(),
  stage: z.strictObject({ weather: Weather.optional(), lamp: Lamp.optional() }).optional(),
});

export const StoryNodeSchema = z.strictObject({
  id: Id,
  clock: Clock,
  title: Title,
  stage: z.strictObject({
    weather: Weather,
    lamp: Lamp,
  }),
  audio: z.strictObject({
    beds: z.array(AudioBed).max(3).refine((beds) => beds.filter((bed) => bed.startsWith('heartbeat_')).length <= 1, 'Use only one heartbeat bed per node'),
    cue: AudioCue.optional(),
  }),
  clue: Id.optional(),
  beats: z.array(BeatSchema).min(1).max(64),
  choices: z.array(ChoiceSchema).max(12),
});
export const StorySchema = z.strictObject({
  id: Id,
  title: Title,
  meta: StoryMeta.optional(),
  theme: ThemeSchema.optional(),
  start: Id,
  characters: z.array(z.strictObject({ name: Title, description: Paragraph })).min(1).max(12)
    .refine((entries) => new Set(entries.map(({ name }) => name.trim())).size === entries.length, 'Cast names must be unique')
    .optional(),
  clues: z.array(Id).max(MAX_DECLARED_CLUES),
  endings: z.array(Id).min(1).max(64),
  nodes: z.array(StoryNodeSchema).min(1).max(512),
});

export type Beat = z.infer<typeof BeatSchema>;
export type Story = z.infer<typeof StorySchema>;
export type StoryNode = z.infer<typeof StoryNodeSchema>;
export type Choice = z.infer<typeof ChoiceSchema>;
export type Mix = 'stereo' | 'left' | 'right';

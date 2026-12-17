import { z } from 'zod';

const Id = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
const Title = z.string().trim().min(1).max(200);
const Paragraph = z.string().trim().min(1).max(2400);
const Clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/);
const MAX_DECLARED_CLUES = 16;

export const ChoiceSchema = z.strictObject({
  label: Title,
  to: Id,
  clue: Id.optional(),
  requiresClues: z.array(Id).max(MAX_DECLARED_CLUES).optional(),
  requiresMix: z.literal('right').optional(),
});
export const StoryNodeSchema = z.strictObject({
  id: Id,
  clock: Clock,
  title: Title,
  stage: z.strictObject({
    weather: z.enum(['clear', 'drizzle', 'storm']),
    lamp: z.enum(['off', 'amber', 'rise']),
  }),
  audio: z.strictObject({
    beds: z.array(z.enum(['tape_hiss', 'mung_rain', 'projector_r'])).max(3),
    cue: z.enum(['pot_thunder', 'archive_mix']).optional(),
  }),
  artifact: z.strictObject({ title: Title, lines: z.array(Paragraph).min(1).max(12) }).optional(),
  text: z.array(Paragraph).min(1).max(16),
  choices: z.array(ChoiceSchema).max(12),
});
export const StorySchema = z.strictObject({
  id: Id,
  title: Title,
  start: Id,
  clues: z.array(Id).max(MAX_DECLARED_CLUES),
  endings: z.array(Id).min(1).max(64),
  nodes: z.array(StoryNodeSchema).min(1).max(512),
});

export type Story = z.infer<typeof StorySchema>;
export type StoryNode = z.infer<typeof StoryNodeSchema>;
export type Choice = z.infer<typeof ChoiceSchema>;
export type Mix = 'stereo' | 'left' | 'right';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  StorySchema, hasRequiredClues, isChoiceAvailable, validateStory,
  type Choice, type StoryNode, type Story,
} from '../src/index.ts';

const scene = (id: string, choices: Choice[] = []): StoryNode => ({
  id, title: id, clock: '19:50:00',
  stage: { weather: 'clear', lamp: 'off' },
  audio: { beds: [] }, text: ['下雨之前。'], choices,
});
const choice = (to: string, attrs: Partial<Choice> = {}): Choice => ({ to, label: to, ...attrs });
const story = (nodes: StoryNode[], clues: string[] = [], endings = ['end']): Story => ({
  id: 'fixture', title: 'Fixture', start: 'start', clues, endings, nodes,
});
function errors(input: unknown, regex: RegExp) {
  const result = validateStory(input);
  assert.equal(result.ok, false, 'expected validation to reject');
  if (!result.ok) assert.match(result.issues.join('\n'), regex);
}

test('finds shortest playable paths rather than treating a gated edge as reachable by default', () => {
  const result = validateStory(story([
    scene('start', [choice('probe'), choice('end', { requiresClues: ['trace'] })]),
    scene('probe', [choice('start', { clue: 'trace', requiresMix: 'right' })]),
    scene('end'),
  ], ['trace']));
  assert(result.ok);
  assert.equal(result.summary.states, 5);
  assert.deepEqual(result.summary.endingPaths.end, [
    { from: 'start', to: 'probe', label: 'probe' },
    { from: 'probe', to: 'start', label: 'start', mix: 'right', clue: 'trace' },
    { from: 'start', to: 'end', label: 'end' },
  ]);
});

test('validates key shapes, 24-hour clocks and unknown audio enums', () => {
  const node = scene('start', [choice('end')]);
  const valid = story([node, scene('end')]);
  assert(StorySchema.safeParse(valid).success);
  errors({ ...valid, nodes: [{ ...node, clock: '25:03:00' }, scene('end')] }, /nodes\.0\.clock/);
  errors({ ...valid, nodes: [{ ...node, stage: { ...node.stage, lamp: 'glare' } }, scene('end')] }, /nodes\.0\.stage\.lamp/);
  errors({ ...valid, nodes: [{ ...node, audio: { beds: ['mp3'] } }, scene('end')] }, /nodes\.0\.audio\.beds\.0/);
  errors({ ...valid, alien: true }, /Unrecognized key/);
});

test('reports duplicates and broken or dangling references together', () => {
  errors(story([
    scene('start', [choice('missing', { requiresClues: ['x'], clue: 'y' })]),
    scene('start', [choice('end')]), scene('end'),
  ]), /Duplicate node: start[\s\S]+broken link to missing[\s\S]+unknown granted clue y[\s\S]+unknown required clue x/);
  errors({ ...story([scene('start', [choice('end')]), scene('end')]), start: 'gone' }, /Unknown start/);
  errors(story([scene('start', [choice('end')]), scene('end')], [], ['other']), /Unknown ending/);
});

test('rejects any structural disconnection and reachable closed loop even when one ending is reachable', () => {
  errors(story([scene('start', [choice('end')]), scene('orphan', [choice('end')]), scene('end')]), /unreachable from start: orphan/i);
  errors(story([
    scene('start', [choice('loop'), choice('end')]), scene('loop', [choice('loop')]), scene('end'),
  ]), /No route to an ending from loop/);
  errors(story([scene('start', [choice('end')]), scene('end', [choice('start')])]), /Ending end must be terminal/);
});

test('rejects acquiring a clue from its own locked choice', () => {
  errors(story([
    scene('start', [choice('end', { clue: 'token', requiresClues: ['token'] })]), scene('end'),
  ], ['token']), /Ending unreachable[\s\S]+Clue cannot be obtained[\s\S]+clue conditions can never be met/);
});

test('rejects a playable state trapped without clues on a bypass branch', () => {
  errors(story([
    scene('start', [choice('a'), choice('b', { clue: 'token' })]),
    scene('a', [choice('door')]),
    scene('b', [choice('door')]),
    scene('door', [choice('door'), choice('end', { requiresClues: ['token'] })]),
    scene('end'),
  ], ['token']), /door: no playable exit to an ending with clues \[\]/);
});

test('rejects a redundant but impossible clue gate even when the target has another path', () => {
  errors(story([
    scene('start', [choice('left', { clue: 'token' }), choice('right')]),
    scene('left', [choice('end')]),
    scene('right', [choice('end', { label: 'locked', requiresClues: ['token'] }), choice('end')]),
    scene('end'),
  ], ['token']), /right choice 1 to end: clue conditions can never be met/);
});

test('caps state growth in heavily branching graphs', () => {
  const clues = Array.from({ length: 16 }, (_, i) => `flag_${i}`);
  const nodes = clues.map((clue, i) => {
    const to = i === 15 ? 'end' : `p${i + 1}`;
    return scene(i === 0 ? 'start' : `p${i}`, [
      choice(to, { label: 'Collect', clue }), choice(to, { label: 'Skip' }),
    ]);
  });
  errors(story([...nodes, scene('end')], clues), /reachable-state limit/);
});

test('UI choice logic matches clue and channel requirements', () => {
  const gated = choice('end', { requiresMix: 'right', requiresClues: ['token'] });
  assert.equal(hasRequiredClues(gated, new Set(['token'])), true);
  assert.equal(isChoiceAvailable(gated, new Set(['token']), 'stereo'), false);
  assert.equal(isChoiceAvailable(gated, new Set(['token']), 'left'), false);
  assert.equal(isChoiceAvailable(gated, new Set(), 'right'), false);
  assert.equal(isChoiceAvailable(gated, new Set(['token']), 'right'), true);
});

test('packaged story reaches all four endings; archive cannot bypass three clues and the right channel', () => {
  const input: unknown = JSON.parse(readFileSync(
    new URL('../../../stories/rain-archive-v2/story.json', import.meta.url), 'utf8',
  ));
  const result = validateStory(input, { rainArchiveV2: true });
  assert(result.ok, result.ok ? undefined : result.issues.join('\n'));
  assert.equal(result.summary.nodes, 15);
  assert.deepEqual(new Set(result.summary.endings), new Set(['silence', 'thunder', 'city', 'archive']));
  const path = result.summary.endingPaths.archive;
  assert(path);
  assert.equal(path.at(-1)?.from, 'switch');
  assert.deepEqual(new Set(path.flatMap((step) => step.clue ? [step.clue] : [])),
    new Set(['right_channel', 'meal_ticket', 'umbrella_secret']));
  assert.equal(path.find((step) => step.clue === 'right_channel')?.mix, 'right');

  const malformed = structuredClone(result.story);
  const finalChoice = malformed.nodes.find((node) => node.id === 'switch')?.choices.find((option) => option.to === 'archive');
  assert(finalChoice);
  finalChoice.requiresClues = ['meal_ticket', 'right_channel'];
  errors(malformed, /archive choice requiresClues must contain exactly/);
});

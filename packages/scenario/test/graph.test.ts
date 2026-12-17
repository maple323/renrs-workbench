import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  BeatSchema, StorySchema, hasRequiredClues, isChoiceAvailable, validateStory,
  type Choice, type StoryNode, type Story,
} from '../src/index.ts';

const scene = (id: string, choices: Choice[] = []): StoryNode => ({
  id, title: id, clock: '19:50:00',
  stage: { weather: 'clear', lamp: 'off' },
  audio: { beds: [] },
  beats: [{ speaker: null, mood: null, sfx: null, hud: null, artifact: null, text: '下雨之前。' }], choices,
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
  assert(StorySchema.safeParse({ ...valid, characters: [{ name: '陈默', description: '播音员' }] }).success);
  errors({ ...valid, characters: [{ name: '陈默', description: '播音员' }, { name: ' 陈默 ', description: '档案员' }] },
    /characters: Cast names must be unique/);
  errors({ ...valid, characters: [] }, /characters:/);
});

test('requires all six beat fields, only supported cues and a valid presentation hold', () => {
  const beat = scene('start').beats[0]!;
  // Proof that parsing the authored literal does not trim or rewrite it.
  const original = '  「……满，先别敲……」 ';
  assert.equal(BeatSchema.parse({ ...beat, text: original }).text, original);
  for (const field of ['speaker', 'mood', 'sfx', 'hud', 'artifact', 'text'] as const) {
    const omitted = Object.fromEntries(Object.entries(beat).filter(([name]) => name !== field));
    assert.equal(BeatSchema.safeParse(omitted).success, false, field);
  }
  assert.equal(BeatSchema.safeParse({ ...beat, text: '  ' }).success, false);
  assert.equal(BeatSchema.safeParse({ ...beat, sfx: 'external_audio' }).success, false);
  assert.equal(BeatSchema.safeParse({ ...beat, hud: { gainDb: 42 } }).success, false);
  assert.equal(BeatSchema.safeParse({ ...beat, holdMs: -3 }).success, false);
  assert(BeatSchema.safeParse({ ...beat, sfx: 'glass_impact', hud: { shake: true }, holdMs: 3000 }).success);
  assert(BeatSchema.safeParse({ ...beat, sfx: 'pot_grain_l', holdMs: 5000 }).success);
  assert.equal(BeatSchema.safeParse({ ...beat, holdMs: 4000 }).success, false);
});

test('grant-on-entry works for the start, revisit loops and edge rewards', () => {
  const result = validateStory(story([
    { ...scene('start', [choice('probe', { clue: 'edge', requiresClues: ['initial'] })]), clue: 'initial' },
    { ...scene('probe', [choice('start'), choice('end', { requiresClues: ['edge', 'entry'] })]),
      clue: 'entry', clock: '19:40:00' },
    scene('end'),
  ], ['initial', 'edge', 'entry']));
  assert(result.ok);
  assert.deepEqual(result.summary.endingPaths.end?.[0], {
    from: 'start', label: 'probe', to: 'probe', clue: 'edge', entryClue: 'entry',
  });
  errors(story([
    { ...scene('start', [choice('end')]), clue: 'unknown' }, scene('end'),
  ]), /unknown entry clue unknown/);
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
    new URL('../../../tests/fixtures/rain-archive-v2.json', import.meta.url), 'utf8',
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
  assert.equal(path.find((step) => step.clue === 'right_channel')?.to, 'whisper');
  const actual = new Map(result.story.nodes.map((node) => [node.id, node]));
  const authorized = {
    studio: ['19:50:00', 'tape', 'pan'],
    tape: ['19:51:30', 'whisper', 'pan'],
    pan: ['19:52:45', 'logbook', 'tape', 'crew'],
    whisper: ['19:54:10', 'logbook', 'crew'],
    logbook: ['19:55:20', 'crew', 'credits'],
    crew: ['19:56:15', 'umbrella', 'credits'],
    umbrella: ['19:57:30', 'credits', 'rehearsal', 'city'],
    credits: ['19:58:20', 'silence', 'rehearsal', 'city', 'switch'],
    rehearsal: ['19:59:10', 'early', 'thunder'],
    early: ['19:59:40', 'thunder', 'city'],
    switch: ['19:59:52', 'archive', 'silence'],
    silence: ['20:00:00'], thunder: ['20:00:00'], city: ['20:00:00'], archive: ['20:00:00'],
  };
  for (const [id, structure] of Object.entries(authorized)) {
    const node = actual.get(id);
    assert(node, id);
    assert.deepEqual([node.clock, ...node.choices.map((item) => item.to)], structure, id);
    assert(node.beats.length > 1, id);
  }

  const malformed = structuredClone(result.story);
  const locked = malformed.nodes.find((node) => node.id === 'credits')?.choices.find((option) => option.to === 'switch');
  assert(locked);
  locked.requiresClues = ['meal_ticket', 'right_channel'];
  errors(malformed, /switch choice requiresClues must contain exactly/);

  const shortcut = structuredClone(result.story);
  shortcut.nodes.find((node) => node.id === 'studio')!.choices.push(choice('archive'));
  errors(shortcut, /archive must be entered from switch only/);
});

test('authored dialogue remains verbatim, including punctuation and nested quotes', () => {
  const input: unknown = JSON.parse(readFileSync(
    new URL('../../../tests/fixtures/rain-archive-v2.json', import.meta.url), 'utf8',
  ));
  const { nodes } = StorySchema.parse(input);
  const expected: Record<string, string[]> = {
    studio: [
      '「陈默，十分钟。台长今晚也在车里听，别出岔子。」',
      '「……等等。零点零毫米。白杨里那天一滴雨都没下。那我耳朵里这十二分钟特大暴雨……是从哪儿录的？」',
      '「把！带！子！关！了！别播！那场雨是我外婆拿锅炒的！」',
      '「保安呢？！陈默你别管外面那个疯丫头，把推子试好，气象局的数据谁会去查——」',
    ],
    tape: [
      '「雨点落在地面的分布应该是随机泊松过程。哪怕是铁皮棚，也不会有周期性。」',
      '「……不对。00:19.4，左声道。有颗『雨点』撞上锅沿，滚了个半圆，又滑回去了。真正的雨不会拐弯。」',
      '「……满，先别敲……」',
    ],
    pan: [
      '「沙——哗啦啦——」',
      '「半碗陈年绿豆，配白杨里放映队四号炒锅。顺时针是阵雨，颠两下就是瓢泼。满意了？现在把磁带退出来给我。」',
      '「……不关你的事。反正你不能播。」',
    ],
    whisper: [
      '「小满，盯紧银幕。等那个当妈的把伞扔了，你再敲锅盖打雷，听见没？」',
      '「……嗯。」',
      '「……车票买好了，明天一早去深圳。别告诉娃，就说我出差。」',
      '「……草。难怪她死活不让播。」',
    ],
    logbook: ['「林哥，如果我把一场假雨当真雨播出去，我这五年录的三百盘真雨，就全成了笑话。」'],
    crew: [
      '「外婆！那是假的！他们播出去全城都会知道咱们拿绿豆糊弄人，还会——」',
      '「最后那声雷，这丫头愣是没敲。」',
    ],
    umbrella: ['「我就想，锅盖一响，大家都得吓一跳，电影就结束了，明天就来了。……让他们再哭三秒钟吧。」'],
    credits: ['「傻丫头，戏台上的停顿，也是戏呀。」'],
    early: ['「还早呢！撑伞的时候她还以为孩子丢了呢。得见着人了，连伞都顾不上拿了，才轮到我打雷！」'],
    switch: [
      '「只要听见的人动了心，绿豆炒出来的也是真雨。」',
      '「你这主持人怎么废话这么多。十秒了，推不推？」',
    ],
    silence: ['「卖瓜的，你毛巾借我用用。」'],
    thunder: ['「下班！走，外婆请你吃夜宵！」'],
  };
  for (const node of nodes) {
    const utterances = node.beats.filter((beat) => beat.speaker).map((beat) => beat.text);
    assert.deepEqual(utterances, expected[node.id] ?? [], node.id);
  }
});

test('authored controls carry the required paper, stereo and timed ending cues in order', () => {
  const input: unknown = JSON.parse(readFileSync(
    new URL('../../../tests/fixtures/rain-archive-v2.json', import.meta.url), 'utf8',
  ));
  const { nodes } = StorySchema.parse(input);
  const beats = (id: string) => nodes.find((node) => node.id === id)!.beats;
  assert(beats('studio').some((beat) => beat.artifact?.lines.includes('2017.07.23 白杨里观测站 晴 0.0mm')));
  assert(beats('studio').some((beat) => beat.sfx === 'glass_impact' && beat.hud?.shake));
  assert(beats('tape').some((beat) => beat.sfx === 'pot_grain_l' && beat.text.includes('00:19.4')));
  assert(beats('whisper').some((beat) => beat.sfx === 'projector_r' && beat.hud?.mix === 'right' && beat.hud.gainDb === 18));
  assert(beats('logbook').some((beat) => beat.artifact?.title.includes('饭票')));
  assert(beats('credits').some((beat) => beat.artifact?.title.includes('报幕')));
  assert.equal(beats('umbrella')[0]?.holdMs, 5000);
  assert.equal(beats('silence')[0]?.holdMs, 3000);
  assert.equal(beats('silence')[1]?.sfx, 'line_ring');
  assert(beats('thunder').some((beat) => beat.sfx === 'pot_thunder' && beat.hud?.meter === 'peak' && beat.stage?.lamp === 'rise'));
  assert(beats('city').some((beat) => beat.sfx === 'city_rain'));
  assert.equal(beats('archive')[0]?.holdMs, 3000);
  assert.deepEqual(beats('archive').slice(1, 3).map((beat) => beat.sfx), ['archive_mix', 'pot_thunder']);
  assert(beats('archive').at(-1)?.artifact?.title.includes('ARC-0000'));
});

test('beat clue unlocks a same-node choice, but a clue on its destination does not', async () => {
  const input = JSON.parse(readFileSync(new URL('../../../examples/minimal/story.json', import.meta.url), 'utf8'));
  const ok = validateStory(input);
  assert(ok.ok);
  assert.deepEqual(ok.summary.endingPaths.done![0]?.beatClues, ['seal']);
  input.nodes[1].beats[0].clue = input.nodes[0].beats[1].clue;
  delete input.nodes[0].beats[1].clue;
  const blocked = validateStory(input);
  assert(!blocked.ok);
  assert(blocked.issues.some((issue) => issue.includes('Ending unreachable')));
  input.nodes[1].beats[0].clue = 'undeclared';
  const bogus = validateStory(input);
  assert(!bogus.ok);
  assert(bogus.issues.some((issue) => issue.includes('unknown clue undeclared')));
});

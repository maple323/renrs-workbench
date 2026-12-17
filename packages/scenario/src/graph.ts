import { StorySchema, type Story } from './schema.ts';

const MAX_STATES = 25_000;
const RAIN_ENDINGS = ['silence', 'thunder', 'city', 'archive'] as const;
const RAIN_CLUES = ['right_channel', 'meal_ticket', 'umbrella_secret'] as const;
const RAIN_NODES = [
  'studio', 'tape', 'pan', 'whisper', 'logbook', 'crew', 'umbrella', 'credits',
  'rehearsal', 'early', 'switch', ...RAIN_ENDINGS,
] as const;

export type EndingStep = { from: string; label: string; to: string; mix?: 'right'; clue?: string };
export type StorySummary = {
  nodes: number;
  edges: number;
  states: number;
  endings: string[];
  clues: string[];
  endingPaths: Record<string, EndingStep[]>;
};
export type ValidationResult =
  | { ok: true; story: Story; summary: StorySummary }
  | { ok: false; issues: string[] };

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated];
}

function visit<Id>(starts: readonly Id[], neighbors: (id: Id) => Iterable<Id>): Set<Id> {
  const queue = [...starts];
  const seen = new Set(queue);
  for (let head = 0; head < queue.length; head++) {
    for (const id of neighbors(queue[head]!)) {
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push(id);
    }
  }
  return seen;
}

function rainContract(story: Story): string[] {
  const issues: string[] = [];
  const checkExact = (field: string, current: readonly string[], expected: readonly string[]) => {
    const ids = new Set(current);
    if (current.length !== expected.length || expected.some((id) => !ids.has(id))) {
      issues.push(`${field} must contain exactly: ${expected.join(', ')}`);
    }
  };
  if (story.id !== 'rain-archive-v2') issues.push('Story id must be rain-archive-v2');
  if (story.start !== 'studio') issues.push('Rain Archive must start in studio');
  checkExact('Rain Archive story nodes', story.nodes.map((node) => node.id), RAIN_NODES);
  checkExact('Rain Archive endings', story.endings, RAIN_ENDINGS);
  checkExact('Rain Archive clues', story.clues, RAIN_CLUES);
  let archiveEntrances = 0;
  for (const node of story.nodes) {
    for (const choice of node.choices) {
      if (choice.to === 'archive') {
        archiveEntrances++;
        if (node.id !== 'switch') issues.push('archive must be entered from switch only');
        checkExact('archive choice requiresClues', choice.requiresClues ?? [], RAIN_CLUES);
      }
      if (choice.clue === 'right_channel' && choice.requiresMix !== 'right') {
        issues.push(`${node.id}: right_channel clue requires isolating the right channel`);
      }
    }
  }
  if (archiveEntrances !== 1) issues.push('Rain Archive must have exactly one choice leading to archive');
  return issues;
}

/**
 * Validate both static topology and reachable play states (node + acquired-clue mask).
 * Channel selection can be changed freely before any choice, so a right-only choice is a
 * deliberate gesture in its witness, not a separate graph state. Clues are monotonic.
 */
export function validateStory(raw: unknown, options: { rainArchiveV2?: boolean } = {}): ValidationResult {
  const parsed = StorySchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((e) => `${e.path.join('.') || 'story'}: ${e.message}`) };
  }
  const story = parsed.data;
  const issues: string[] = [];
  const byId = new Map(story.nodes.map((node) => [node.id, node]));
  const endings = new Set(story.endings);
  const clueBits = new Map(story.clues.map((clue, index) => [clue, 1 << index]));
  if (options.rainArchiveV2 ?? story.id === 'rain-archive-v2') issues.push(...rainContract(story));
  for (const [description, values] of [
    ['node', story.nodes.map((node) => node.id)], ['ending', story.endings], ['clue', story.clues],
  ] as const) {
    for (const duplicate of duplicates(values)) issues.push(`Duplicate ${description}: ${duplicate}`);
  }

  if (!byId.has(story.start)) issues.push(`Unknown start node: ${story.start}`);
  for (const terminal of endings) {
    if (!byId.has(terminal)) issues.push(`Unknown ending node: ${terminal}`);
  }

  const incoming = new Map(story.nodes.map((node) => [node.id, [] as string[]]));
  let edges = 0;
  for (const node of story.nodes) {
    if (endings.has(node.id) && node.choices.length > 0) issues.push(`Ending ${node.id} must be terminal`);
    if (!endings.has(node.id) && node.choices.length === 0) issues.push(`Non-ending ${node.id} has no exits`);
    for (const label of duplicates(node.choices.map((choice) => choice.label))) {
      issues.push(`${node.id}: duplicate choice label "${label}"`);
    }
    for (const bed of duplicates(node.audio.beds)) issues.push(`${node.id}: duplicate audio bed ${bed}`);
    for (const [i, choice] of node.choices.entries()) {
      edges++;
      const location = `${node.id} choice ${i + 1}`;
      const predecessors = incoming.get(choice.to);
      if (predecessors) predecessors.push(node.id);
      else issues.push(`${location}: broken link to ${choice.to}`);
      if (choice.clue && !clueBits.has(choice.clue)) issues.push(`${location}: unknown granted clue ${choice.clue}`);
      for (const clue of choice.requiresClues ?? []) {
        if (!clueBits.has(clue)) issues.push(`${location}: unknown required clue ${clue}`);
      }
      for (const clue of duplicates(choice.requiresClues ?? [])) {
        issues.push(`${location}: duplicate clue requirement ${clue}`);
      }
    }
  }
  if (issues.length > 0) return { ok: false, issues };

  const reachable = visit([story.start], (id) => byId.get(id)!.choices.map((choice) => choice.to));
  const canFinish = visit(story.endings, (id) => incoming.get(id)!);
  for (const node of story.nodes) {
    if (!reachable.has(node.id)) issues.push(`Node unreachable from start: ${node.id}`);
    if (!canFinish.has(node.id)) issues.push(`No route to an ending from ${node.id} (closed loop or dead end)`);
  }
  if (issues.length > 0) return { ok: false, issues };

  const details = new Map(story.nodes.map((node) => [
    node.id,
    node.choices.map((choice) => ({
      choice,
      grant: choice.clue ? clueBits.get(choice.clue)! : 0,
      need: (choice.requiresClues ?? []).reduce((mask, clue) => mask | clueBits.get(clue)!, 0),
    })),
  ] as const));
  type State = { node: string; mask: number; parents: number[]; first?: { parent: number; step: EndingStep } };
  const states: State[] = [{ node: story.start, mask: 0, parents: [] }];
  const indexByKey = new Map([[story.start + ':0', 0]]);
  const terminalStates: number[] = [];
  const firstEnding = new Map<string, number>();
  const traversed = new Map(story.nodes.map(({ id }) => [id, new Set<number>()]));
  const playableNodes = new Set<string>();
  let attained = 0;

  for (let head = 0; head < states.length; head++) {
    const { node, mask } = states[head]!;
    playableNodes.add(node);
    attained |= mask;
    if (endings.has(node)) {
      if (!firstEnding.has(node)) firstEnding.set(node, head);
      terminalStates.push(head);
    }

    for (const [i, { choice, need, grant }] of details.get(node)!.entries()) {
      if ((mask & need) !== need) continue;
      traversed.get(node)!.add(i);
      const nextMask = mask | grant;
      const key = `${choice.to}:${nextMask}`;
      const existing = indexByKey.get(key);
      if (existing !== undefined) {
        states[existing]!.parents.push(head);
        continue;
      }
      if (states.length >= MAX_STATES) {
        return { ok: false, issues: [`Story exceeds the ${MAX_STATES} reachable-state limit; simplify clue branching`] };
      }
      indexByKey.set(key, states.length);
      const step: EndingStep = { from: node, label: choice.label, to: choice.to };
      if (choice.requiresMix) step.mix = choice.requiresMix;
      if (choice.clue) step.clue = choice.clue;
      states.push({ node: choice.to, mask: nextMask, parents: [head], first: { parent: head, step } });
    }
  }

  for (const terminal of story.endings) {
    if (!firstEnding.has(terminal)) issues.push(`Ending unreachable with clue requirements: ${terminal}`);
  }
  for (const [clue, bit] of clueBits) {
    if ((attained & bit) === 0) issues.push(`Clue cannot be obtained: ${clue}`);
  }
  for (const node of story.nodes) {
    if (!playableNodes.has(node.id)) issues.push(`Node unreachable with clue requirements: ${node.id}`);
    for (const [i, { choice, need }] of details.get(node.id)!.entries()) {
      if (need && !traversed.get(node.id)!.has(i)) {
        issues.push(`${node.id} choice ${i + 1} to ${choice.to}: clue conditions can never be met`);
      }
    }
  }
  const playableFinish = visit(terminalStates, (index) => states[index]!.parents);
  const traps = new Map<string, number>();
  for (const [index, { node, mask }] of states.entries()) {
    if (!playableFinish.has(index) && !traps.has(node)) traps.set(node, mask);
  }
  for (const [node, mask] of traps) {
    const clues = story.clues.filter((clue) => (mask & clueBits.get(clue)!) !== 0);
    issues.push(`${node}: no playable exit to an ending with clues [${clues.join(', ')}]`);
  }
  if (issues.length > 0) return { ok: false, issues };

  const endingPaths = Object.fromEntries(story.endings.map((terminal) => {
    const steps: EndingStep[] = [];
    let previous = states[firstEnding.get(terminal)!]!.first;
    while (previous) {
      steps.push(previous.step);
      previous = states[previous.parent]!.first;
    }
    return [terminal, steps.reverse()] as const;
  }));
  return {
    ok: true,
    story,
    summary: { nodes: story.nodes.length, edges, states: states.length, endings: [...story.endings], clues: [...story.clues], endingPaths },
  };
}

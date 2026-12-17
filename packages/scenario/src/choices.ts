import type { Choice, Mix } from './schema.ts';

export function hasRequiredClues(choice: Choice, clues: ReadonlySet<string>): boolean {
  return choice.requiresClues?.every((clue) => clues.has(clue)) ?? true;
}

export function isChoiceAvailable(choice: Choice, clues: ReadonlySet<string>, mix: Mix): boolean {
  return hasRequiredClues(choice, clues) && (choice.requiresMix === undefined || choice.requiresMix === mix);
}

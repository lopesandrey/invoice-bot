import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { State } from './types.js';

const FILE = 'state.json';

// 00026 (november/2026) was sent by hand before the bot existed.
export function initialState(): State {
  return {
    nextNumber: 27,
    months: { '2026-11': { status: 'sent', number: 26 } },
    history: [],
    draft: null,
    pendingSend: null,
    lastReminderDate: null,
  };
}

function isState(value: any): value is State {
  return (
    typeof value === 'object' && value !== null &&
    Number.isInteger(value.nextNumber) && value.nextNumber > 0 &&
    typeof value.months === 'object' && value.months !== null &&
    Array.isArray(value.history) &&
    typeof value.draft === 'object' &&
    typeof value.pendingSend === 'object' &&
    (value.lastReminderDate === null || typeof value.lastReminderDate === 'string')
  );
}

export function loadState(dataDir: string): State {
  const path = join(dataDir, FILE);
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return initialState();
    throw error;
  }
  // Never fall back to the initial state here: that would reuse invoice numbers.
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    value = undefined;
  }
  if (!isState(value)) throw new Error(`${path} is corrupt. Fix or restore it before starting the bot.`);
  return value;
}

export function saveState(dataDir: string, state: State): void {
  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, FILE);
  const temporary = `${path}.tmp`;
  const fd = openSync(temporary, 'w', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(state, null, 2));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, path);
}

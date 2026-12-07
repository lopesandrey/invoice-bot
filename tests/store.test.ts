import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { initialState, loadState, saveState } from '../src/store.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'store-'));
});

test('missing file gives the initial state', () => {
  expect(loadState(dir)).toEqual(initialState());
  expect(initialState().nextNumber).toBe(27);
  expect(initialState().months).toEqual({ '2026-11': { status: 'sent', number: 26 } });
});

test('round trip leaves no temporary file', () => {
  saveState(dir, { ...initialState(), nextNumber: 30 });
  expect(loadState(dir).nextNumber).toBe(30);
  expect(readdirSync(dir)).toEqual(['state.json']);
});

test.each(['', '{"nextNumber": 2', '{}', 'null'])('corrupt state %j throws instead of resetting', (raw) => {
  writeFileSync(join(dir, 'state.json'), raw);
  expect(() => loadState(dir)).toThrow('state.json');
});

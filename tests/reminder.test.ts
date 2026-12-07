import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import type { MailResult } from '../src/mail.js';
import { missedMonths, reminderDue, tick } from '../src/reminder.js';
import { InvoiceService } from '../src/service.js';
import { initialState } from '../src/store.js';
import { config } from './fixtures.js';

const at = (iso: string) => new Date(iso); // Sao Paulo = UTC-3

test('not before the first January reminder', () => {
  expect(reminderDue(initialState(), at('2026-12-20T15:00:00Z'))).toBe(false);
});
test('09:00 on the 1st', () => {
  expect(reminderDue(initialState(), at('2027-01-01T11:59:00Z'))).toBe(false);
  expect(reminderDue(initialState(), at('2027-01-01T12:00:00Z'))).toBe(true);
});
test('once a day, again the next day', () => {
  const state = { ...initialState(), lastReminderDate: '2027-01-01' };
  expect(reminderDue(state, at('2027-01-01T20:00:00Z'))).toBe(false);
  expect(reminderDue(state, at('2027-01-02T12:00:00Z'))).toBe(true);
});
test.each(['sent', 'skipped'] as const)('quiet after %s', (status) => {
  const state = initialState();
  state.months['2026-12'] = { status };
  expect(reminderDue(state, at('2027-01-02T12:00:00Z'))).toBe(false);
});
test('late start still reminds', () => {
  expect(reminderDue(initialState(), at('2027-01-17T18:00:00Z'))).toBe(true);
});
test('missed months', () => {
  expect(missedMonths(initialState(), at('2027-01-01T12:00:00Z'))).toEqual([]);
  expect(missedMonths(initialState(), at('2027-03-01T12:00:00Z'))).toEqual(['2026-12', '2027-01']);
  const old = initialState();
  old.months['2025-01'] = { status: 'sent', number: 1 };
  expect(missedMonths(old, at('2027-01-01T12:00:00Z'))).toEqual([]);
});

let now: Date;
let sent: string[];
let failures: number;
let results: MailResult[];
let service: InvoiceService;

const api = {
  sendMessage: async (_chat: number, text: string) => {
    if (failures-- > 0) throw new Error('network down');
    sent.push(text);
  },
  sendDocument: async () => {
    sent.push('<pdf>');
  },
} as any;

const run = () => tick({ service, api, chatId: 1, now: () => now });

beforeEach(() => {
  now = at('2027-01-01T12:00:00Z');
  sent = [];
  failures = 0;
  results = [];
  service = new InvoiceService({
    dataDir: mkdtempSync(join(tmpdir(), 'reminder-')),
    config,
    from: 'sender@example.com',
    now: () => now,
    mailer: async () => results.shift() ?? { kind: 'accepted' },
  });
});

test('reminds once with the default item', async () => {
  await run();
  await run();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain('Time for invoice 00027 (december/2026).');
});

test('a failed Telegram call is retried', async () => {
  failures = 1;
  await expect(run()).rejects.toThrow('network down');
  expect(service.state().lastReminderDate).toBeNull();
  await run();
  expect(sent).toHaveLength(1);
  expect(service.state().lastReminderDate).toBe('2027-01-01');
});

test('says which months were missed and how to clear them', async () => {
  now = at('2027-02-01T12:00:00Z');
  await run();
  expect(sent[0]).toBe('Not sent or skipped: december/2026. Use /invoice 2026-12 or /skip 2026-12.');
  expect(sent[1]).toContain('(january/2027)');
});

test('a half-filled draft is announced as unfinished', async () => {
  const draft = service.startDraft(null);
  service.changeItem(draft.id);
  await run();
  expect(sent).toEqual(['You have an unfinished invoice.', 'Item description?']);
});

test('asks about an unresolved send', async () => {
  results = [{ kind: 'unknown', reason: 'timeout' }];
  const draft = service.startDraft(null);
  service.useDefault(draft.id);
  const preview = (await service.preview(draft.id))!;
  await service.send(draft.id, preview.issueDate, preview.key);
  await run();
  expect(sent.at(-1)).toContain('Was it sent?');
});

import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import type { MailMessage, MailResult } from '../src/mail.js';
import { InvoiceService } from '../src/service.js';
import { loadState } from '../src/store.js';
import { config } from './fixtures.js';

let dir: string;
let now: Date;
let calls: MailMessage[];
let results: MailResult[];
let during: () => void;
let svc: InvoiceService;

const make = (overrides: Partial<ConstructorParameters<typeof InvoiceService>[0]> = {}) =>
  new InvoiceService({
    dataDir: dir,
    config,
    from: 'sender@example.com',
    now: () => now,
    mailer: async (message) => {
      calls.push(message);
      during();
      return results.shift() ?? { kind: 'accepted' };
    },
    ...overrides,
  });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'service-'));
  now = new Date('2027-01-01T12:00:00Z');
  calls = [];
  results = [];
  during = () => {};
  svc = make();
});

const ready = async () => {
  const d = svc.startDraft(null);
  svc.useDefault(d.id);
  return (await svc.preview(d.id))!;
};

test('preview describes the invoice that would be sent', async () => {
  const p = await ready();
  expect(p.number).toBe(27);
  expect(p.referenceMonth).toBe('2026-12');
  expect(p.issueDate).toBe('2027-01-01');
  expect(p.message.subject).toBe('Invoice - december/2026');
  expect(p.warning).toBeNull();
  expect(calls).toHaveLength(0);
});

test('accepted send advances the number once', async () => {
  const p = await ready();
  expect(await svc.send(p.draftId, p.issueDate, p.key)).toEqual({ kind: 'sent', number: 27, nextNumber: 28 });
  expect(await svc.send(p.draftId, p.issueDate, p.key)).toEqual({ kind: 'ignored' });
  expect(calls).toHaveLength(1);
  expect(svc.state().months['2026-12']).toEqual({ status: 'sent', number: 27 });
  expect(svc.state().history).toHaveLength(1);
  expect(readdirSync(join(dir, 'invoices'))).toEqual(['00027-december-2026.pdf']);
});

test('concurrent taps send once', async () => {
  const p = await ready();
  await Promise.all([svc.send(p.draftId, p.issueDate, p.key), svc.send(p.draftId, p.issueDate, p.key)]);
  expect(calls).toHaveLength(1);
});

test('mailer sees pendingSend already on disk', async () => {
  const p = await ready();
  let onDisk: number | undefined;
  during = () => { onDisk = loadState(dir).pendingSend?.number; };
  await svc.send(p.draftId, p.issueDate, p.key);
  expect(onDisk).toBe(27);
});

test('nothing can change the state while a send is in flight', async () => {
  const p = await ready();
  const seen: unknown[] = [];
  during = () => {
    seen.push(svc.isSending(), svc.resolveUnknown(false), svc.cancel(), svc.skip(), svc.setNumber(40));
    expect(() => svc.startDraft(null)).toThrow('waiting for confirmation');
  };
  await svc.send(p.draftId, p.issueDate, p.key);
  expect(seen).toEqual([true, false, false, null, false]);
  expect(svc.state().nextNumber).toBe(28);
});

test('rejected keeps the draft and the number', async () => {
  const p = await ready();
  results = [{ kind: 'rejected', reason: 'bad password' }];
  expect(await svc.send(p.draftId, p.issueDate, p.key)).toEqual({ kind: 'rejected', reason: 'bad password' });
  expect(svc.state().nextNumber).toBe(27);
  expect(svc.state().draft?.id).toBe(p.draftId);
  expect(svc.state().pendingSend).toBeNull();
});

test('unknown blocks until resolved, even after a restart', async () => {
  const p = await ready();
  results = [{ kind: 'unknown', reason: 'timeout' }];
  expect(await svc.send(p.draftId, p.issueDate, p.key)).toEqual({ kind: 'unknown' });
  svc = make();
  expect(await svc.send(p.draftId, p.issueDate, p.key)).toEqual({ kind: 'unknown' });
  expect(calls).toHaveLength(1);
  expect(() => svc.startDraft(null)).toThrow('waiting for confirmation');
  expect(svc.setNumber(40)).toBe(false);
  expect(svc.cancel()).toBe(false);
  expect(svc.skip()).toBeNull();
  expect(svc.resolveUnknown(true)).toBe(true);
  expect(svc.state().nextNumber).toBe(28);
  expect(svc.state().draft).toBeNull();
  expect(svc.state().months['2026-12']).toEqual({ status: 'sent', number: 27 });
});

test('a mailer that throws counts as unknown', async () => {
  svc = make({ mailer: async () => { throw new Error('boom'); } });
  const p = await ready();
  expect(await svc.send(p.draftId, p.issueDate, p.key)).toEqual({ kind: 'unknown' });
  expect(svc.state().pendingSend?.number).toBe(27);
});

test('resolveUnknown(false) keeps the draft and the number', async () => {
  const p = await ready();
  results = [{ kind: 'unknown', reason: 'timeout' }];
  await svc.send(p.draftId, p.issueDate, p.key);
  expect(svc.resolveUnknown(false)).toBe(true);
  expect(svc.state().pendingSend).toBeNull();
  expect(svc.state().nextNumber).toBe(27);
  expect(svc.state().draft?.id).toBe(p.draftId);
});

test('approval on a later day returns a new preview and sends nothing', async () => {
  const p = await ready();
  now = new Date('2027-01-02T12:00:00Z');
  const result = await svc.send(p.draftId, p.issueDate, p.key);
  expect(result.kind).toBe('stale');
  expect(result.kind === 'stale' && result.preview.issueDate).toBe('2027-01-02');
  expect(calls).toHaveLength(0);
});

test('a number changed after the preview needs a new approval', async () => {
  const p = await ready();
  expect(svc.setNumber(31)).toBe(true);
  const result = await svc.send(p.draftId, p.issueDate, p.key);
  expect(result.kind === 'stale' && result.preview.number).toBe(31);
  expect(calls).toHaveLength(0);
  const fresh = (result as { preview: { key: string } }).preview;
  expect((await svc.send(p.draftId, p.issueDate, fresh.key)).kind).toBe('sent');
});

test('configuration changed after the preview needs a new approval', async () => {
  const p = await ready();
  svc = make({ config: { ...config, email: { ...config.email, to: 'other@example.com' } } });
  expect((await svc.send(p.draftId, p.issueDate, p.key)).kind).toBe('stale');
  expect(calls).toHaveLength(0);
});

test('old draft id does nothing', async () => {
  const p = await ready();
  svc.startDraft(null);
  expect(await svc.send(p.draftId, p.issueDate, p.key)).toEqual({ kind: 'ignored' });
  expect(svc.useDefault(p.draftId)).toBe(false);
  expect(await svc.preview(p.draftId)).toBeNull();
  expect(calls).toHaveLength(0);
});

test('buttons from the wrong step do nothing', () => {
  const d = svc.startDraft(null);
  expect(svc.addAnother(d.id)).toBe(false);
  expect(svc.defaultQuantity(d.id)).toBe(false);
  expect(svc.input('hello')).toBeNull();
});

test('already-sent reference month carries a warning', async () => {
  const d = svc.startDraft('2026-11');
  svc.useDefault(d.id);
  expect((await svc.preview(d.id))!.warning).toBe('Reference month november/2026 was already sent as 00026.');
});

test('change then add another builds two items', () => {
  const d = svc.startDraft(null);
  svc.changeItem(d.id);
  svc.input('Design');
  svc.input('100,50');
  svc.input('2');
  svc.addAnother(d.id);
  svc.input('Hosting');
  svc.input('10');
  svc.defaultQuantity(d.id);
  expect(svc.state().draft!.items).toEqual([
    { description: 'Design', unitPriceCents: 10050, quantity: 2 },
    { description: 'Hosting', unitPriceCents: 1000, quantity: 1 },
  ]);
});

test('bad input keeps the step and explains', () => {
  const d = svc.startDraft(null);
  svc.changeItem(d.id);
  expect(svc.input('x'.repeat(201))).toMatchObject({ ok: false });
  svc.input('Design');
  const result = svc.input('1.000');
  expect(result).toMatchObject({ ok: false });
  expect(result && !result.ok && result.error).toContain('thousands');
  expect(svc.state().draft!.step).toBe('price');
});

test('skip marks the month and keeps the number', () => {
  svc.startDraft(null);
  expect(svc.skip()).toBe('2026-12');
  expect(svc.state().months['2026-12']).toEqual({ status: 'skipped' });
  expect(svc.state().nextNumber).toBe(27);
  expect(svc.state().draft).toBeNull();
});

test('a missed month can be skipped, a future one cannot', () => {
  now = new Date('2027-03-01T12:00:00Z');
  expect(svc.skip('2026-12')).toBe('2026-12');
  expect(svc.skip('2027-03')).toBeNull();
});

test('skip never overwrites a sent month', async () => {
  const p = await ready();
  await svc.send(p.draftId, p.issueDate, p.key);
  expect(svc.skip()).toBeNull();
  expect(svc.state().months['2026-12']).toEqual({ status: 'sent', number: 27 });
});

test('draft from an earlier month expires unless it has an override', () => {
  svc.startDraft(null);
  now = new Date('2027-02-01T12:00:00Z');
  svc.expireDraft();
  expect(svc.state().draft).toBeNull();

  svc.startDraft('2027-01');
  now = new Date('2027-03-01T12:00:00Z');
  svc.expireDraft();
  expect(svc.state().draft).not.toBeNull();
});

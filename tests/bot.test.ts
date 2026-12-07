import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test, vi } from 'vitest';
import { createBot } from '../src/bot.js';
import type { MailMessage, MailResult } from '../src/mail.js';
import { InvoiceService } from '../src/service.js';
import { config } from './fixtures.js';

const OWNER = 42;
let service: InvoiceService;
let calls: MailMessage[];
let results: MailResult[];
let recorded: { method: string; payload: any }[];
let bot: ReturnType<typeof createBot>;
let updateId = 0;

beforeEach(() => {
  calls = [];
  results = [];
  recorded = [];
  service = new InvoiceService({
    dataDir: mkdtempSync(join(tmpdir(), 'bot-')),
    config,
    from: 'sender@example.com',
    now: () => new Date('2027-01-01T12:00:00Z'),
    mailer: async (m) => {
      calls.push(m);
      return results.shift() ?? { kind: 'accepted' };
    },
  });
  bot = createBot({
    token: '1:test',
    chatId: OWNER,
    service,
    botInfo: { id: 1, is_bot: true, first_name: 'Test', username: 'test_bot' } as any,
  });
  bot.api.config.use(async (_prev, method, payload) => {
    recorded.push({ method, payload });
    return { ok: true, result: {} } as any;
  });
});

const from = (id: number) => ({ id, is_bot: false, first_name: 'U' });
const chat = (id: number) => ({ id, type: 'private' as const, first_name: 'U' });

function say(text: string, chatId = OWNER) {
  const command = text.startsWith('/') ? text.split(' ')[0] : null;
  return bot.handleUpdate({
    update_id: ++updateId,
    message: {
      message_id: updateId, date: 0, chat: chat(chatId), from: from(chatId), text,
      ...(command ? { entities: [{ type: 'bot_command', offset: 0, length: command.length }] } : {}),
    },
  } as any);
}

function tap(data: string, chatId = OWNER) {
  return bot.handleUpdate({
    update_id: ++updateId,
    callback_query: {
      id: String(updateId), from: from(chatId), chat_instance: 'x', data,
      message: { message_id: 1, date: 0, chat: chat(chatId) },
    },
  } as any);
}

const texts = () => recorded.filter((r) => r.method === 'sendMessage').map((r) => r.payload.text as string);
const draftId = () => service.state().draft!.id;

function lastButton(label: string): string {
  const buttons = recorded.flatMap((r) => r.payload.reply_markup?.inline_keyboard?.flat() ?? []);
  const found = buttons.filter((b: any) => b.text === label).at(-1);
  if (!found) throw new Error(`No button ${label}`);
  return found.callback_data;
}

async function toPreview() {
  await say('/invoice');
  await tap(lastButton('Use this'));
  await tap(lastButton('No'));
}

test('full default flow sends once', async () => {
  await say('/invoice');
  expect(texts().at(-1)).toBe('Time for invoice 00027 (december/2026).\nSoftware Development, 1 x U$1000,00');
  await tap(lastButton('Use this'));
  await tap(lastButton('No'));
  expect(recorded.some((r) => r.method === 'sendDocument')).toBe(true);
  expect(texts().at(-1)).toContain('From: "Sam Sender" <sender@example.com>\nTo: client@example.com\nSubject: Invoice - december/2026');
  expect(calls).toHaveLength(0);
  const send = lastButton('Send');
  await tap(send);
  await tap(send);
  expect(calls).toHaveLength(1);
  expect(texts()).toContain('Sent. Next number: 00028.');
  expect(texts().at(-1)).toBe('This button is no longer valid.');
});

test('stranger is ignored and logged', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  await say('/invoice', 999);
  await tap('sent:yes:abc', 999);
  expect(recorded).toEqual([]);
  expect(service.state().draft).toBeNull();
  expect(log).toHaveBeenCalledWith('Ignored message from chat 999');
  log.mockRestore();
});

test('a changed item goes through description, price and quantity', async () => {
  await say('/invoice');
  await tap(lastButton('Change'));
  await say('Design');
  await say('1.000');
  expect(texts()).toContain('Use a price like 1000, 1000,50 or 1000.50, without thousands separators.');
  expect(service.state().draft!.step).toBe('price');
  await say('100');
  await tap(lastButton('1'));
  expect(texts().at(-1)).toBe('Design, 1 x U$100,00\nAdd another item?');
});

test('buttons from an old draft do nothing', async () => {
  await toPreview();
  const send = lastButton('Send');
  const cancel = lastButton('Cancel');
  await say('/invoice');
  const fresh = draftId();
  await tap(send);
  await tap(cancel);
  expect(calls).toHaveLength(0);
  expect(draftId()).toBe(fresh);
  expect(texts().slice(-2)).toEqual(['This button is no longer valid.', 'This button is no longer valid.']);
});

test('refusal is reported and the draft can be sent again', async () => {
  results = [{ kind: 'rejected', reason: 'bad password' }];
  await toPreview();
  await tap(lastButton('Send'));
  expect(texts().at(-1)).toBe('Gmail refused the message: bad password\nThe draft is kept.');
  await tap(lastButton('Send'));
  expect(calls).toHaveLength(2);
  expect(service.state().nextNumber).toBe(28);
});

test('unknown outcome asks and yes records it', async () => {
  results = [{ kind: 'unknown', reason: 'timeout' }];
  await toPreview();
  await tap(lastButton('Send'));
  expect(texts().at(-1)).toBe("I cannot tell whether invoice 00027 went out. Check Gmail's Sent folder. Was it sent?");
  await say('/invoice');
  expect(texts().at(-1)).toContain('Was it sent?');
  const yes = lastButton('Yes');
  await tap(yes);
  expect(service.state().nextNumber).toBe(28);
  expect(texts().at(-1)).toBe('Recorded as sent. Next number: 00028.');
  await tap(yes);
  expect(texts().at(-1)).toBe('This button is no longer valid.');
});

test('unknown outcome answered no shows the preview again', async () => {
  results = [{ kind: 'unknown', reason: 'timeout' }];
  await toPreview();
  await tap(lastButton('Send'));
  const no = lastButton('No');
  recorded = [];
  await tap(no);
  expect(recorded.some((r) => r.method === 'sendDocument')).toBe(true);
  expect(service.state().nextNumber).toBe(27);
});

test('every callback is answered', async () => {
  await toPreview();
  await tap('nonsense');
  expect(recorded.filter((r) => r.method === 'answerCallbackQuery')).toHaveLength(3);
});

test('setnumber, status, skip and cancel', async () => {
  await say('/setnumber 31');
  await say('/status');
  expect(texts().at(-1)).toBe('Next number: 00031\ndecember/2026: pending');
  await say('/setnumber x');
  expect(texts().at(-1)).toBe('Usage: /setnumber 31');
  await say('/invoice 2027-13');
  expect(texts().at(-1)).toBe('Usage: /invoice or /invoice 2027-01');
  await say('/cancel');
  expect(texts().at(-1)).toBe('Nothing to cancel.');
  await say('/skip');
  expect(texts().at(-1)).toBe('Skipped december/2026. The next number stays 00031.');
});

test('an older Send button never sends what a newer preview shows', async () => {
  await toPreview();
  const old = lastButton('Send');
  await say('/setnumber 40');
  const fresh = lastButton('Send');
  expect(fresh).not.toBe(old);
  await tap(old);
  expect(calls).toHaveLength(0);
  expect(texts()).toContain('The date or invoice details changed. Here is the new preview.');
  await tap(lastButton('Send'));
  expect(calls).toHaveLength(1);
  expect(calls[0].text).toContain('invoice 00040');
});

test('Skip month on a draft for another month skips that month only', async () => {
  await say('/invoice 2026-10');
  await tap(lastButton('Skip month'));
  expect(service.state().months['2026-10']).toEqual({ status: 'skipped' });
  expect(service.state().months['2026-12']).toBeUndefined();
  expect(service.state().draft).toBeNull();
});

test('skip accepts a month', async () => {
  await say('/skip 2026-10');
  expect(service.state().months['2026-10']).toEqual({ status: 'skipped' });
  await say('/skip abc');
  expect(texts().at(-1)).toBe('Usage: /skip or /skip 2027-01');
});

test('setnumber during a preview shows a new preview', async () => {
  await toPreview();
  recorded = [];
  await say('/setnumber 31');
  expect(recorded.some((r) => r.method === 'sendDocument')).toBe(true);
});

test('an unknown command is not taken as an item description', async () => {
  await say('/invoice');
  await tap(lastButton('Change'));
  await say('/hepl');
  expect(service.state().draft!.step).toBe('description');
  expect(texts().at(-1)).toContain('/invoice');
});

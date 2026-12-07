import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { loadConfig, loadEnv } from '../src/config.js';

const example = () => JSON.parse(readFileSync('config.example.json', 'utf8'));

function temp(content: unknown): string {
  const path = join(mkdtempSync(join(tmpdir(), 'config-')), 'config.json');
  writeFileSync(path, JSON.stringify(content));
  return path;
}

test('example config loads', () => {
  const loaded = loadConfig('config.example.json');
  expect(loaded.email.to).toBe('client@example.com');
  expect(loaded.defaultItem).toEqual({ description: 'Software Development', unitPriceCents: 100000, quantity: 1 });
});

test('missing field is named', () => {
  const broken = example();
  delete broken.email.to;
  expect(() => loadConfig(temp(broken))).toThrow('email.to');
});

test('unreadable price is refused', () => {
  const broken = example();
  broken.defaultItem.unitPrice = '1.000';
  expect(() => loadConfig(temp(broken))).toThrow('defaultItem.unitPrice');
});

const env = {
  TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '0', GMAIL_USER: 'sender@example.com', GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop',
};

test('env loads, with spaces removed from the app password', () => {
  expect(loadEnv(env)).toEqual({
    telegramToken: 't', chatId: 0, gmailUser: 'sender@example.com', gmailAppPassword: 'abcdefghijklmnop', dataDir: 'data',
  });
});

test('missing env variable is named', () => {
  expect(() => loadEnv({})).toThrow('TELEGRAM_BOT_TOKEN');
  expect(() => loadEnv({ ...env, TELEGRAM_CHAT_ID: 'abc' })).toThrow('TELEGRAM_CHAT_ID');
});

import { readFileSync } from 'node:fs';
import { parseMoney } from './rules.js';
import type { LineItem } from './types.js';

export interface AppConfig {
  issuer: string[];
  issuedTo: string[];
  paymentDetails: string[];
  contact: { email: string; phone: string };
  email: { to: string; senderName: string; body: string };
  defaultItem: LineItem;
}

export interface Env {
  telegramToken: string;
  chatId: number;
  gmailUser: string;
  gmailAppPassword: string;
  dataDir: string;
}

// The recipient and the default item come from the environment; the rest from the JSON file.
export function loadConfig(path: string, source: NodeJS.ProcessEnv): AppConfig {
  let raw: any;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read ${path}: ${(error as Error).message}`);
  }

  const fail = (field: string): never => {
    throw new Error(`Invalid or missing "${field}" in ${path}`);
  };
  const text = (value: unknown, field: string): string =>
    typeof value === 'string' && value.trim() !== '' ? value : fail(field);
  const lines = (value: unknown, field: string): string[] =>
    Array.isArray(value) && value.length > 0 ? value.map((line) => text(line, field)) : fail(field);

  return {
    issuer: lines(raw?.issuer, 'issuer'),
    issuedTo: lines(raw?.issuedTo, 'issuedTo'),
    paymentDetails: lines(raw?.paymentDetails, 'paymentDetails'),
    contact: {
      email: text(raw?.contact?.email, 'contact.email'),
      phone: text(raw?.contact?.phone, 'contact.phone'),
    },
    email: {
      to: requireEnv(source, 'INVOICE_TO'),
      senderName: text(raw?.email?.senderName, 'email.senderName'),
      body: text(raw?.email?.body, 'email.body'),
    },
    defaultItem: {
      description: requireEnv(source, 'ITEM_DESCRIPTION'),
      unitPriceCents: readPrice(source, 'ITEM_PRICE'),
      quantity: 1,
    },
  };
}

function requireEnv(source: NodeJS.ProcessEnv, name: string): string {
  const value = source[name]?.trim();
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

function readPrice(source: NodeJS.ProcessEnv, name: string): number {
  const cents = parseMoney(requireEnv(source, name));
  if (cents === null) throw new Error(`${name} must look like 1000 or 1000,00, without thousands separators`);
  return cents;
}

export function loadEnv(source: NodeJS.ProcessEnv): Env {
  const required = (name: string) => requireEnv(source, name);

  const telegramToken = required('TELEGRAM_BOT_TOKEN');
  const chatId = Number(required('TELEGRAM_CHAT_ID'));
  if (!Number.isInteger(chatId)) throw new Error('TELEGRAM_CHAT_ID must be a whole number');

  return {
    telegramToken,
    chatId,
    gmailUser: required('GMAIL_USER'),
    gmailAppPassword: required('GMAIL_APP_PASSWORD').replace(/\s+/g, ''),
    dataDir: source.DATA_DIR?.trim() || 'data',
  };
}

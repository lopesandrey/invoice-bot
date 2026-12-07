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

export function loadConfig(path: string): AppConfig {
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

  const quantity = raw?.defaultItem?.quantity;

  return {
    issuer: lines(raw?.issuer, 'issuer'),
    issuedTo: lines(raw?.issuedTo, 'issuedTo'),
    paymentDetails: lines(raw?.paymentDetails, 'paymentDetails'),
    contact: {
      email: text(raw?.contact?.email, 'contact.email'),
      phone: text(raw?.contact?.phone, 'contact.phone'),
    },
    email: {
      to: text(raw?.email?.to, 'email.to'),
      senderName: text(raw?.email?.senderName, 'email.senderName'),
      body: text(raw?.email?.body, 'email.body'),
    },
    defaultItem: {
      description: text(raw?.defaultItem?.description, 'defaultItem.description'),
      unitPriceCents:
        parseMoney(text(raw?.defaultItem?.unitPrice, 'defaultItem.unitPrice')) ?? fail('defaultItem.unitPrice'),
      quantity: Number.isInteger(quantity) && quantity > 0 ? quantity : fail('defaultItem.quantity'),
    },
  };
}

export function loadEnv(source: NodeJS.ProcessEnv): Env {
  const required = (name: string): string => {
    const value = source[name]?.trim();
    if (!value) throw new Error(`Missing environment variable ${name}`);
    return value;
  };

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

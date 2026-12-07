import { createTransport } from 'nodemailer';
import type { AppConfig } from './config.js';
import type { InvoiceData } from './pdf.js';
import { formatDate, formatMoney, formatNumber, monthLabel, pdfFileName, totalCents } from './rules.js';

export interface MailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  attachment: { filename: string; content: Buffer };
}

export type MailResult =
  | { kind: 'accepted' }
  | { kind: 'rejected'; reason: string }
  | { kind: 'unknown'; reason: string };

export type Mailer = (message: MailMessage) => Promise<MailResult>;

export interface Transport {
  sendMail(message: object): Promise<unknown>;
}

export function composeMessage(config: AppConfig, from: string, data: InvoiceData, pdf: Buffer): MailMessage {
  const values: Record<string, string> = {
    number: formatNumber(data.number),
    referenceMonth: monthLabel(data.referenceMonth),
    total: formatMoney(totalCents(data.items)),
    dueDate: formatDate(data.dueDate),
    senderName: config.email.senderName,
  };
  return {
    from: `"${config.email.senderName}" <${from}>`,
    to: config.email.to,
    subject: `Invoice - ${monthLabel(data.referenceMonth)}`,
    text: config.email.body.replace(/\{(\w+)\}/g, (placeholder, key) => values[key] ?? placeholder),
    attachment: { filename: pdfFileName(data.referenceMonth), content: pdf },
  };
}

const NOT_STARTED_TIMEOUTS = ['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT'];

// "rejected" means the message certainly did not go out. Anything we cannot prove is "unknown".
export function classifySendError(error: unknown): 'rejected' | 'unknown' {
  const e = (error ?? {}) as { responseCode?: unknown; code?: string; originalCode?: string; timeoutType?: string };
  if (typeof e.responseCode === 'number') return 'rejected';
  if (e.code === 'EAUTH' || e.code === 'EDNS') return 'rejected';
  if (e.originalCode === 'ECONNREFUSED') return 'rejected';
  if (e.code === 'ETIMEDOUT' && NOT_STARTED_TIMEOUTS.includes(e.timeoutType ?? '')) return 'rejected';
  return 'unknown';
}

export function createMailer(transport: Transport): Mailer {
  return async ({ attachment, ...message }) => {
    try {
      await transport.sendMail({ ...message, attachments: [{ ...attachment, contentType: 'application/pdf' }] });
      return { kind: 'accepted' };
    } catch (error) {
      const reason = (error as { message?: string } | undefined)?.message ?? String(error);
      return { kind: classifySendError(error), reason };
    }
  };
}

export function createGmailTransport(user: string, appPassword: string): Transport {
  return createTransport({
    service: 'gmail',
    auth: { user, pass: appPassword },
    connectionTimeout: 30_000,
    greetingTimeout: 30_000,
    socketTimeout: 120_000,
  });
}

import { expect, test } from 'vitest';
import { classifySendError, composeMessage, createMailer, type MailMessage } from '../src/mail.js';
import { config, data } from './fixtures.js';

const message: MailMessage = {
  from: 'a@example.com', to: 'b@example.com', subject: 's', text: 't',
  attachment: { filename: 'f.pdf', content: Buffer.from('x') },
};

test('composes subject, body and attachment', () => {
  const m = composeMessage(config, 'sender@example.com', data, Buffer.from('x'));
  expect(m.subject).toBe('Invoice - december/2026');
  expect(m.from).toBe('"Sam Sender" <sender@example.com>');
  expect(m.to).toBe(config.email.to);
  expect(m.text).toContain('invoice 00027 for december/2026');
  expect(m.text).toContain('Total: U$1000,00');
  expect(m.text).toContain('Due date: 01/05/2027');
  expect(m.text).not.toMatch(/\{\w+\}/);
  expect(m.attachment.filename).toBe('december-2026.pdf');
});

test.each([
  [{ responseCode: 550 }, 'rejected'],
  [{ responseCode: 421 }, 'rejected'],
  [{ code: 'EAUTH' }, 'rejected'],
  [{ code: 'EDNS' }, 'rejected'],
  [{ code: 'ESOCKET', originalCode: 'ECONNREFUSED' }, 'rejected'],
  [{ code: 'ETIMEDOUT', timeoutType: 'CONNECT_TIMEOUT' }, 'rejected'],
  [{ code: 'ETIMEDOUT', timeoutType: 'GREETING_TIMEOUT' }, 'rejected'],
  [{ code: 'ETIMEDOUT', timeoutType: 'UPGRADE_TIMEOUT' }, 'rejected'],
  [{ code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT' }, 'unknown'],
  [{ code: 'ECONNECTION' }, 'unknown'],
  [new Error('boom'), 'unknown'],
  [undefined, 'unknown'],
])('classifies %o as %s', (error, kind) => {
  expect(classifySendError(error)).toBe(kind);
});

test('mailer maps outcomes and attaches the PDF', async () => {
  let sent: any;
  const accepted = createMailer({ sendMail: async (m) => { sent = m; return {}; } });
  expect(await accepted(message)).toEqual({ kind: 'accepted' });
  expect(sent.attachments).toEqual([{ filename: 'f.pdf', content: Buffer.from('x'), contentType: 'application/pdf' }]);

  const refused = createMailer({ sendMail: async () => { throw { responseCode: 550, message: 'no' }; } });
  expect(await refused(message)).toEqual({ kind: 'rejected', reason: 'no' });
});

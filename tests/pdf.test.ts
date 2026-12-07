import { extractText } from 'unpdf';
import { expect, test } from 'vitest';
import { renderInvoice } from '../src/pdf.js';
import { data } from './fixtures.js';

const squash = (s: string) => s.replace(/\s+/g, '');
const read = (buffer: Buffer) => extractText(new Uint8Array(buffer), { mergePages: false });

test('contains every invoice field on one page', async () => {
  const { totalPages, text } = await read(await renderInvoice(data));
  expect(totalPages).toBe(1);
  for (const s of [
    'INVOICE', '00027', 'december/2026', '01/01/2027', '01/05/2027', 'ISSUER:', 'ISSUED TO:', 'PAYMENT DETAILS:',
    'DESCRIPTION', 'UNIT PRICE', 'QTY', 'Software Development', 'U$1000,00', 'CONTACT INFORMATION',
    'sender@example.com', 'ACME DEV LTDA', 'Client Co LTDA', 'Example Bank',
  ]) {
    expect(squash(text.join(''))).toContain(squash(s));
  }
});

test('many items continue on a second page with the total', async () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ description: `Item ${i}`, unitPriceCents: 100, quantity: 1 }));
  const { totalPages, text } = await read(await renderInvoice({ ...data, items }));
  expect(totalPages).toBe(2);
  expect(squash(text[1])).toContain('Item29');
  expect(squash(text[1])).toContain('U$30,00');
});

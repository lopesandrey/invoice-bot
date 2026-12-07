# Invoice Bot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A single-user Telegram bot that reminds its owner monthly, builds the invoice PDF and emails it after approval.

**Architecture:** Pure rule functions at the bottom, a file-backed state store, and an `InvoiceService` that owns the draft and send state machine. The Telegram layer only translates updates into service calls. One Node process in Docker, long polling, a one-minute reminder tick.

**Tech Stack:** Node 22, TypeScript 7.0.2 (ESM, `module: NodeNext`), grammy 1.48.0, pdfkit 0.21.0, nodemailer 10.6.4 (ships its own types), @fontsource/open-sans 5.3.1; dev: vitest 5.1.2, tsx 4.23.15, unpdf 3.0.0, @types/node 22, @types/pdfkit 0.17.7.

**Spec:** `docs/superpowers/specs/2026-12-07-invoice-bot-design.md`

## Global Constraints

- All code, comments, bot messages, log strings and commit messages are in English.
- Never commit `.env`, `data/`, any PDF, or real bank, company or contact data. Tests and examples use fake values.
- Time zone for every date and time decision: `America/Sao_Paulo`.
- Dates in documents and messages: `MM/DD/YYYY`. Money: `U$1000,00`. Invoice number: five digits.
- Subject: `Invoice - <month>/<year>`, month in lowercase English. File name: `<month>-<year>.pdf`.
- Money is stored as integer cents.
- Relative imports use the `.js` extension.

## Review Focus

1. Price typed as `1.000` or `1,000` (thousands separator) must be refused, never read as 3.00. (Task 1)
2. Starting an invoice for a reference month already sent must warn before **Send**. (Task 4)
3. A truncated or invalid `state.json` must stop the bot, never reset the number to 27. (Task 3)
4. Telegram unreachable at reminder time must lead to a retry, not a reminder recorded as delivered. (Task 6)
5. A button from an old draft or old preview must do nothing and send nothing. (Tasks 4 and 5)

## Files

| File | Responsibility |
|---|---|
| `src/types.ts` | Shared types |
| `src/rules.ts` | Dates, months, money, numbering |
| `src/config.ts` | Environment and `data/config.json` |
| `src/pdf.ts` | Invoice rendering |
| `src/mail.ts` | Message composition, SMTP, outcome classification |
| `src/store.ts` | `data/state.json` |
| `src/service.ts` | Draft and send state machine |
| `src/bot.ts` | Telegram conversation |
| `src/reminder.ts` | When to remind |
| `src/main.ts` | Wiring and process lifecycle |

Tests live in `tests/<name>.test.ts`.

---

### Task 1: Project setup and invoice rules

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.build.json`, `src/types.ts`, `src/rules.ts`
- Test: `tests/rules.test.ts`

**Interfaces:**
- Produces, in `src/types.ts`:

```ts
export type Month = string;      // "2026-12"
export type LocalDate = string;  // "2027-01-01"
export interface LineItem { description: string; unitPriceCents: number; quantity: number }
```

- Produces, in `src/rules.ts`:

```ts
export const TIME_ZONE = 'America/Sao_Paulo';
export function localNow(now: Date): { date: LocalDate; month: Month; hour: number };
export function previousMonth(month: Month): Month;
export function monthLabel(month: Month): string;        // "december/2026"
export function pdfFileName(month: Month): string;       // "december-2026.pdf"
export function formatDate(date: LocalDate): string;     // "01/01/2027"
export function dueDate(issue: LocalDate): LocalDate;    // day 5 of that month, or issue if later
export function formatNumber(n: number): string;         // "00027"
export function formatMoney(cents: number): string;      // "U$1000,00"
export function totalCents(items: LineItem[]): number;
export function parseMoney(text: string): number | null; // cents
export function parseQuantity(text: string): number | null;
export function parseMonth(text: string): Month | null;
```

- [ ] **Step 1: Create the project files**

`package.json`: `"type": "module"`, `"private": true`, `engines.node >=22.12`, the pinned versions from Tech Stack, scripts:

```json
{ "test": "vitest run", "typecheck": "tsc -p tsconfig.json --noEmit", "build": "tsc -p tsconfig.build.json", "start": "node --env-file-if-exists=.env dist/main.js", "dev": "tsx --env-file=.env src/main.ts" }
```

`tsconfig.json`: strict, `target ES2023`, `module NodeNext`, includes `src` and `tests`. `tsconfig.build.json` extends it, includes only `src`, `rootDir src`, `outDir dist`.

Run: `npm install`
Expected: `package-lock.json` created, no errors.

- [ ] **Step 2: Write the failing test**

```ts
test('local time is Sao Paulo, not UTC', () => {
  expect(localNow(new Date('2027-01-01T02:00:00Z'))).toEqual({ date: '2026-12-31', month: '2026-12', hour: 23 });
});
test('months', () => {
  expect(previousMonth('2027-01')).toBe('2026-12');
  expect(monthLabel('2026-12')).toBe('december/2026');
  expect(pdfFileName('2026-12')).toBe('december-2026.pdf');
});
test('dates', () => {
  expect(formatDate('2027-01-01')).toBe('01/01/2027');
  expect(dueDate('2027-01-01')).toBe('2027-01-05');
  expect(dueDate('2027-01-05')).toBe('2027-01-05');
  expect(dueDate('2027-01-06')).toBe('2027-01-06');
});
test('number and money format', () => {
  expect(formatNumber(27)).toBe('00027');
  expect(formatMoney(100000)).toBe('U$1000,00');
  expect(formatMoney(5)).toBe('U$0,05');
  expect(totalCents([{ description: 'a', unitPriceCents: 150, quantity: 3 }])).toBe(450);
});
test.each([['1000', 100000], ['1000,50', 100050], ['1000.50', 100050], [' 10,5 ', 1050]])('parseMoney accepts %s', (t, v) => {
  expect(parseMoney(t)).toBe(v);
});
test.each(['1.000', '1,000', '1.000,00', '0', '-5', 'abc', ''])('parseMoney refuses %j', (t) => {
  expect(parseMoney(t)).toBeNull();
});
test('quantity and month input', () => {
  expect(parseQuantity('2')).toBe(2);
  expect(parseQuantity('0')).toBeNull();
  expect(parseQuantity('1.5')).toBeNull();
  expect(parseMonth('2027-01')).toBe('2027-01');
  expect(parseMonth('2027-13')).toBeNull();
});
```

- [ ] **Step 3: Run it** — `npm test` — Expected: FAIL, `../src/rules.js` not found.
- [ ] **Step 4: Implement `src/types.ts` and `src/rules.ts`.** Use `Intl.DateTimeFormat` for the time zone, no date library.
- [ ] **Step 5: Verify** — `npm test && npm run typecheck` — Expected: all pass.
- [ ] **Step 6: Commit** — `git add package.json package-lock.json tsconfig*.json src tests && git commit -m "feat: add invoice date, money and numbering rules"`

---

### Task 2: Configuration and PDF

**Files:**
- Create: `src/config.ts`, `src/pdf.ts`, `config.example.json`, `.env.example`, `scripts/render-sample.ts`
- Test: `tests/config.test.ts`, `tests/pdf.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:

```ts
// src/config.ts
export interface AppConfig {
  issuer: string[];
  issuedTo: string[];
  paymentDetails: string[];
  contact: { email: string; phone: string };
  email: { to: string; senderName: string; body: string };
  defaultItem: LineItem;
}
export interface Env { telegramToken: string; chatId: number; gmailUser: string; gmailAppPassword: string; dataDir: string }
export function loadConfig(path: string): AppConfig;           // throws, naming the bad field
export function loadEnv(source: NodeJS.ProcessEnv): Env;       // throws, naming the missing variable

// src/pdf.ts
export interface InvoiceData {
  number: number; referenceMonth: Month; issueDate: LocalDate; dueDate: LocalDate; items: LineItem[];
  issuer: string[]; issuedTo: string[]; paymentDetails: string[]; contact: { email: string; phone: string };
}
export function renderInvoice(data: InvoiceData): Promise<Buffer>;
```

`config.example.json` (fake data). In the file, `defaultItem` is `{ "description": "Software Development", "unitPrice": "1000,00", "quantity": 1 }`; `loadConfig` converts `unitPrice` with `parseMoney`. `email.body`:

```
Hello,

Please find attached invoice {number} for {referenceMonth}.
Total: {total}
Due date: {dueDate}

Best regards,
{senderName}
```

`.env.example`: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID=0`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`. `DATA_DIR` is optional, default `data`. `TELEGRAM_CHAT_ID=0` is valid (used while discovering the real ID). Spaces in `GMAIL_APP_PASSWORD` are removed.

- [ ] **Step 1: Write the failing tests**

```ts
// config
test('example config loads', () => {
  expect(loadConfig('config.example.json').defaultItem).toEqual({ description: 'Software Development', unitPriceCents: 100000, quantity: 1 });
});
test('missing field is named', () => { /* write a temp file without email.to */ expect(() => loadConfig(tmp)).toThrow('email.to'); });
test('missing env variable is named', () => { expect(() => loadEnv({})).toThrow('TELEGRAM_BOT_TOKEN'); });

// pdf
const squash = (s: string) => s.replace(/\s+/g, '');
async function read(buf: Buffer) { return extractText(new Uint8Array(buf), { mergePages: false }); }

test('contains every invoice field on one page', async () => {
  const { totalPages, text } = await read(await renderInvoice(sample));
  expect(totalPages).toBe(1);
  for (const s of ['INVOICE', '00027', 'december/2026', '01/01/2027', '01/05/2027', 'ISSUER:', 'ISSUED TO:', 'PAYMENT DETAILS:',
    'DESCRIPTION', 'UNIT PRICE', 'QTY', 'Software Development', 'U$1000,00', 'CONTACT INFORMATION', 'sender@example.com'])
    expect(squash(text.join(''))).toContain(squash(s));
});
test('many items continue on a second page with the total', async () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ description: `Item ${i}`, unitPriceCents: 100, quantity: 1 }));
  const { totalPages, text } = await read(await renderInvoice({ ...sample, items }));
  expect(totalPages).toBe(2);
  expect(squash(text[1])).toContain('Item29');
  expect(squash(text[1])).toContain('U$30,00');
});
```

- [ ] **Step 2: Run** — `npm test` — Expected: FAIL, modules not found.
- [ ] **Step 3: Implement `src/config.ts`** with hand-written validation (no schema library).
- [ ] **Step 4: Implement `renderInvoice`** in `src/pdf.ts`.

A4 (595.28 x 841.89), `margin: 0`, absolute positioning. Fonts: `@fontsource/open-sans/files/open-sans-latin-{400,700}-normal.woff`, resolved with `import.meta.resolve`. Text color and lines `#3d3b3a`, line width 0.75. Body size 10, `characterSpacing: 1`. Coordinates in points, `y` is the text top:

| Element | Position |
|---|---|
| Top rule | x 69.5 to 314.7, y 88 |
| `INVOICE` title | x 333.4, y 62.2, size 38, spacing set so it ends at x 526 |
| `INVOICE NUMBER` and value (bold) | y 114.3, label x 77.6, value right-aligned at 303.5 |
| REFERENCE MONTH, ISSUE DATE, DUE DATE | y 132.6, 147.6, 162.3 |
| `ISSUER:` (bold), lines | y 201.5; from y 220.1, pitch 13.5, x 76, wrap at x 520 |
| `ISSUED TO:` (bold), lines | y 306.9; from y 325.5 |
| `PAYMENT DETAILS:` (bold), lines | y 388.6; from y 410.1, wrap at x 320 |
| Table header (bold) | y 540.3: DESCRIPTION x 77.4, UNIT PRICE centred 325, QTY centred 416, TOTAL right 520 |
| Header rule | x 69.5 to 525, y 563.3 |
| Rows | from y 571.9: description x 74.4 width 160, price centred 320, qty centred 410, total right 513 |
| Bottom rule (one item) | x 62.5 to 518, y 609.5 |
| `TOTAL` and grand total (bold) | y 618.3, x 70.4, right-aligned 511 |
| `CONTACT INFORMATION` (bold) | right-aligned 521, y 675.3 |
| `E-mail: …`, `Phone Number/Whatsapp: …` | right-aligned 521, y 690.9 and 704.4 |

Config lines are drawn one per array entry. Row pitch is the description height plus 14.5; the bottom rule sits 12.7 below the last row's text; everything below the table shifts with it. If a section above the table grows past the table header, shift the table down. A row that would end below y 780 starts a new page at y 60. The contact block sits at `max(675.3, grand total y + 40)`, on a new page if it would pass y 810.

- [ ] **Step 5: Verify** — `npm test && npm run typecheck` — Expected: all pass.
- [ ] **Step 6: Visual check.** `scripts/render-sample.ts` takes a config path and output path, and renders number 26, reference `2026-11`, issue and due `2026-12-05`. Run it with the example config into a temporary directory, convert with `pdftoppm -png -r 80`, and look at the image. If the original invoice is available outside the repository, compare against it. Fix overlaps and misalignment.
- [ ] **Step 7: Commit** — `git commit -m "feat: add configuration loading and invoice PDF"`

---

### Task 3: Mail and state store

**Files:**
- Create: `src/mail.ts`, `src/store.ts`
- Modify: `src/types.ts`
- Test: `tests/mail.test.ts`, `tests/store.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces:

```ts
// src/types.ts
export interface Draft {
  id: string;                       // 8 hex chars
  createdMonth: Month;              // local month the draft was started in
  items: LineItem[];
  referenceOverride: Month | null;
  step: 'confirmDefault' | 'description' | 'price' | 'quantity' | 'addMore' | 'preview';
  pendingItem: { description?: string; unitPriceCents?: number };
  previewDate: LocalDate | null;
}
export interface PendingSend { draftId: string; number: number; referenceMonth: Month; totalCents: number; startedAt: string }
export interface State {
  nextNumber: number;
  months: Record<Month, { status: 'sent' | 'skipped'; number?: number }>;   // keyed by reference month
  history: { number: number; referenceMonth: Month; totalCents: number; sentAt: string }[];
  draft: Draft | null;
  pendingSend: PendingSend | null;
  lastReminderDate: LocalDate | null;
}

// src/mail.ts
export interface MailMessage { from: string; to: string; subject: string; text: string; attachment: { filename: string; content: Buffer } }
export type MailResult = { kind: 'accepted' } | { kind: 'rejected'; reason: string } | { kind: 'unknown'; reason: string };
export type Mailer = (message: MailMessage) => Promise<MailResult>;
export function composeMessage(config: AppConfig, from: string, data: InvoiceData, pdf: Buffer): MailMessage;
export function classifySendError(error: unknown): 'rejected' | 'unknown';
export function createMailer(transport: { sendMail(m: object): Promise<unknown> }): Mailer;
export function createGmailTransport(user: string, appPassword: string): { sendMail(m: object): Promise<unknown> };

// src/store.ts
export function initialState(): State;  // nextNumber 27, months {"2026-11": {status:"sent", number:26}}, rest empty
export function loadState(dataDir: string): State;
export function saveState(dataDir: string, state: State): void;
```

- [ ] **Step 1: Write the failing tests**

```ts
// mail
test('composes subject, body and attachment', () => {
  const m = composeMessage(config, 'sender@example.com', data, Buffer.from('x'));
  expect(m.subject).toBe('Invoice - december/2026');
  expect(m.from).toBe('"Sam Sender" <sender@example.com>');
  expect(m.to).toBe(config.email.to);
  expect(m.text).toContain('invoice 00027 for december/2026');
  expect(m.text).toContain('Total: U$1000,00');
  expect(m.text).toContain('Due date: 01/05/2027');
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
])('classifies %o as %s', (e, k) => expect(classifySendError(e)).toBe(k));
test('mailer maps outcomes', async () => {
  expect((await createMailer({ sendMail: async () => ({}) })(message)).kind).toBe('accepted');
  expect((await createMailer({ sendMail: async () => { throw { responseCode: 550, message: 'no' }; } })(message))).toEqual({ kind: 'rejected', reason: 'no' });
});

// store
test('missing file gives the initial state', () => expect(loadState(dir)).toEqual(initialState()));
test('round trip leaves no temporary file', () => {
  saveState(dir, { ...initialState(), nextNumber: 30 });
  expect(loadState(dir).nextNumber).toBe(30);
  expect(readdirSync(dir)).toEqual(['state.json']);
});
test.each(['', '{"nextNumber": 2', '{}'])('corrupt state %j throws instead of resetting', (raw) => {
  writeFileSync(join(dir, 'state.json'), raw);
  expect(() => loadState(dir)).toThrow('state.json');
});
```

- [ ] **Step 2: Run** — `npm test` — Expected: FAIL, modules not found.
- [ ] **Step 3: Implement `src/mail.ts`.** Transport: `createTransport({ service: 'gmail', auth, connectionTimeout: 30_000, greetingTimeout: 30_000, socketTimeout: 120_000 })`. `classifySendError` returns `rejected` only for the cases listed in the test; everything else is `unknown`.
- [ ] **Step 4: Implement `src/store.ts`.** Write to `state.json.tmp`, fsync, rename over `state.json`; create the directory if needed.
- [ ] **Step 5: Verify** — `npm test && npm run typecheck` — Expected: all pass.
- [ ] **Step 6: Commit** — `git commit -m "feat: add mail composition, send classification and state store"`

---

### Task 4: Invoice service

**Files:**
- Create: `src/service.ts`
- Test: `tests/service.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 3.
- Produces:

```ts
export interface Preview {
  draftId: string; issueDate: LocalDate; number: number; referenceMonth: Month;
  pdf: Buffer; message: MailMessage; warning: string | null;
}
export type SendResult =
  | { kind: 'sent'; number: number; nextNumber: number }
  | { kind: 'stale'; preview: Preview }
  | { kind: 'rejected'; reason: string }
  | { kind: 'unknown' }
  | { kind: 'ignored' };
export class InvoiceService {
  constructor(deps: { dataDir: string; config: AppConfig; from: string; mailer: Mailer; now: () => Date });
  readonly config: AppConfig;                        // the bot reads defaultItem from here
  state(): State;                                    // read from the store each call
  referenceMonth(draft: Draft): Month;               // override, else month before today
  warning(referenceMonth: Month): string | null;     // set when that month is already sent
  startDraft(referenceOverride: Month | null): Draft;  // replaces any draft
  useDefault(draftId: string): boolean;              // -> addMore
  changeItem(draftId: string): boolean;              // -> description, items cleared
  addAnother(draftId: string): boolean;              // -> description
  defaultQuantity(draftId: string): boolean;         // quantity 1 -> addMore
  input(text: string): { ok: true } | { ok: false; error: string } | null;  // null: no text expected
  preview(draftId: string): Promise<Preview | null>; // -> preview
  send(draftId: string, previewDate: LocalDate): Promise<SendResult>;
  resolveUnknown(sent: boolean): boolean;
  skip(): Month | null;                              // marks previousMonth(today), drops the draft
  cancel(): boolean;
  setNumber(n: number): boolean;
  markReminded(date: LocalDate): void;
  expireDraft(): void;                               // drop a draft from an earlier month with no override
}
```

Rules:
- A method given a `draftId` other than the current draft, or used in the wrong step, changes nothing and returns `false`, `null` or `{kind:'ignored'}`.
- While `pendingSend` is set, `startDraft` throws `Error('A send is waiting for confirmation')`; `send` returns `unknown`; `skip`, `cancel` and `setNumber` change nothing.
- `send`: if today differs from `previewDate`, return `stale` with a new preview. Otherwise render, write `data/invoices/<00027>-<file>.pdf`, save `pendingSend`, then call the mailer. `accepted` commits in one save: `nextNumber`, `months`, `history`, `draft: null`, `pendingSend: null`. `rejected` clears `pendingSend` and keeps the draft. `unknown` keeps both.
- `resolveUnknown(true)` does the same commit from `pendingSend`; `false` only clears `pendingSend`.
- Warning text: `Reference month november/2026 was already sent as 00026.`

- [ ] **Step 1: Write the failing tests.** Setup: temporary `dataDir`, a controllable clock starting at `2027-01-01T12:00:00Z`, a fake mailer that records calls and returns a queued result.

```ts
const ready = async () => { const d = svc.startDraft(null); svc.useDefault(d.id); return (await svc.preview(d.id))!; };

test('accepted send advances the number once', async () => {
  const p = await ready();
  expect(await svc.send(p.draftId, p.issueDate)).toEqual({ kind: 'sent', number: 27, nextNumber: 28 });
  expect(await svc.send(p.draftId, p.issueDate)).toEqual({ kind: 'ignored' });
  expect(calls).toHaveLength(1);
  expect(svc.state().months['2026-12']).toEqual({ status: 'sent', number: 27 });
});
test('concurrent taps send once', async () => {
  const p = await ready();
  await Promise.all([svc.send(p.draftId, p.issueDate), svc.send(p.draftId, p.issueDate)]);
  expect(calls).toHaveLength(1);
});
test('rejected keeps draft and number', ...);   // nextNumber 27, draft kept, pendingSend null
test('unknown blocks until resolved', async () => {
  // result unknown; then send again -> {kind:'unknown'}, calls still 1, startDraft throws, setNumber(40) false
  // resolveUnknown(true) -> nextNumber 28, draft null
});
test('resolveUnknown(false) keeps the draft and number', ...);
test('mailer sees pendingSend already on disk', ...);  // fake mailer reads loadState(dir).pendingSend and expects number 27
test('approval on a later day returns a new preview and sends nothing', ...); // clock +1 day: kind 'stale', preview.issueDate '2027-01-02', calls 0
test('old draft id does nothing', async () => {
  const p = await ready(); svc.startDraft(null);
  expect(await svc.send(p.draftId, p.issueDate)).toEqual({ kind: 'ignored' });
  expect(svc.useDefault(p.draftId)).toBe(false);
  expect(calls).toHaveLength(0);
});
test('already-sent reference month carries a warning', async () => {
  const d = svc.startDraft('2026-11'); svc.useDefault(d.id);
  expect((await svc.preview(d.id))!.warning).toBe('Reference month november/2026 was already sent as 00026.');
});
test('change then add another builds two items', () => {
  const d = svc.startDraft(null); svc.changeItem(d.id);
  svc.input('Design'); svc.input('100,50'); svc.input('2'); svc.addAnother(d.id);
  svc.input('Hosting'); svc.input('10'); svc.defaultQuantity(d.id);
  expect(svc.state().draft!.items).toEqual([
    { description: 'Design', unitPriceCents: 10050, quantity: 2 },
    { description: 'Hosting', unitPriceCents: 1000, quantity: 1 }]);
});
test('bad price keeps the step and explains', ...); // input('1.000') -> ok:false, step 'price'
test('skip marks the month and keeps the number', ...); // skip() === '2026-12', nextNumber 27
test('draft from an earlier month expires unless it has an override', ...);
```

- [ ] **Step 2: Run** — `npm test` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement `src/service.ts`.** In `send`, set an in-memory `sending` flag synchronously, before the first `await`; a call that finds it set returns `{kind:'ignored'}`. Clear it in `finally`.
- [ ] **Step 4: Verify** — `npm test && npm run typecheck` — Expected: all pass.
- [ ] **Step 5: Commit** — `git commit -m "feat: add invoice draft and send state machine"`

---

### Task 5: Telegram conversation

**Files:**
- Create: `src/bot.ts`
- Test: `tests/bot.test.ts`

**Interfaces:**
- Consumes: `InvoiceService` (Task 4), `parseMonth` and formatters (Task 1).
- Produces:

```ts
export function createBot(deps: { token: string; chatId: number; service: InvoiceService; botInfo?: UserFromGetMe }): Bot;
export function promptCurrentStep(api: Api, chatId: number, service: InvoiceService): Promise<void>;
export function askSendOutcome(api: Api, chatId: number, service: InvoiceService): Promise<void>;
```

Prompts (exact copy). `{item}` is one line per item, `<description>, <qty> x <money>`:

| Step | Message | Buttons (callback data) |
|---|---|---|
| confirmDefault | `Time for invoice {number} ({month}).\n{default item}` | Use this `use:<id>`, Change `change:<id>`, Skip month `skip:<id>` |
| description | `Item description?` | |
| price | `Unit price in U$?` | |
| quantity | `Quantity?` | 1 `qty1:<id>` |
| addMore | `{item}\nAdd another item?` | Yes `more:<id>`, No `done:<id>` |
| preview | PDF document, then `From: …\nTo: …\nSubject: …\n\n{body}` | Send `send:<id>:<date>`, Cancel `cancel:<id>` |

Other messages: `Sent. Next number: {n}.` / `Gmail refused the message: {reason}\nThe draft is kept.` (with the Send and Cancel buttons again) / `I cannot tell whether invoice {number} went out. Check Gmail's Sent folder. Was it sent?` with Yes `sent:yes`, No `sent:no` / `This button is no longer valid.` / on a `stale` result, `The date changed. Here is the new preview.` followed by the preview. A warning from the service is put on its own line above the confirmDefault message and above the preview text.

Commands: `/invoice [YYYY-MM]`, `/skip`, `/cancel`, `/status`, `/setnumber N`, as in the spec; bad arguments answer with the usage line. `/status` answers `Next number: 00027\n{month}: sent|skipped|pending`, where month is the one before today.

Every update from a chat other than `chatId` is dropped without a reply and logged as `Ignored message from chat <id>`.

- [ ] **Step 1: Write the failing tests.** Harness: real `InvoiceService` with a temporary directory and fake mailer; `createBot` with a fake `botInfo`; `bot.api.config.use` records `{method, payload}` and returns `{ ok: true, result: {} }` without calling `prev`. Helpers `say(text, chatId?)` and `tap(data)` build `Update` objects for `bot.handleUpdate` (commands need a `bot_command` entity).

```ts
test('full default flow sends once', async () => {
  await say('/invoice'); await tap(`use:${draftId()}`); await tap(`done:${draftId()}`);
  expect(recorded.some(r => r.method === 'sendDocument')).toBe(true);
  expect(calls).toHaveLength(0);                       // nothing sent before approval
  const send = lastButton('Send');
  await tap(send); await tap(send);
  expect(calls).toHaveLength(1);
  expect(texts()).toContain('Sent. Next number: 00028.');
  expect(texts().at(-1)).toBe('This button is no longer valid.');
});
test('stranger is ignored', async () => { await say('/invoice', 999); expect(recorded).toEqual([]); expect(service.state().draft).toBeNull(); });
test('bad price is explained and re-asked', ...);      // change, 'Design', '1.000' -> reply mentions the accepted formats, step 'price'
test('unknown outcome asks and yes records it', ...);  // fake mailer returns unknown; tap sent:yes -> nextNumber 28
test('every callback is answered', ...);               // each tap records answerCallbackQuery
test('setnumber and status', ...);                     // '/setnumber 31' then '/status' contains '00031'; '/setnumber x' shows usage
```

- [ ] **Step 2: Run** — `npm test` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement `src/bot.ts`.** `InlineKeyboard`, `new InputFile(pdf, filename)`, `bot.catch` logging the update id and error message. Never log the token, password or message contents.
- [ ] **Step 4: Verify** — `npm test && npm run typecheck` — Expected: all pass.
- [ ] **Step 5: Commit** — `git commit -m "feat: add Telegram invoice conversation"`

---

### Task 6: Reminders, entry point and deployment

**Files:**
- Create: `src/reminder.ts`, `src/main.ts`, `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `README.md`
- Test: `tests/reminder.test.ts`

**Interfaces:**
- Consumes: Tasks 4 and 5.
- Produces:

```ts
export function reminderDue(state: State, now: Date): boolean;
export function missedMonths(state: State, now: Date): Month[];  // unmarked months after the earliest marked one and before previousMonth(today)
export function tick(deps: { service: InvoiceService; api: Api; chatId: number; now: () => Date }): Promise<void>;
```

`reminderDue`: local hour >= 9, `lastReminderDate` is not today, and either `pendingSend` is set or `previousMonth(today)` has no status.

`tick`: `service.expireDraft()`; if not due, return. If `pendingSend`, `askSendOutcome`. Otherwise, send `Not sent or skipped: {months}. Use /invoice YYYY-MM.` when `missedMonths` is not empty, start a draft if there is none, and `promptCurrentStep`. Call `markReminded` only after the Telegram calls succeed.

- [ ] **Step 1: Write the failing tests**

```ts
const at = (iso: string) => new Date(iso);   // Sao Paulo = UTC-3
test('not before the first January reminder', () => expect(reminderDue(initialState(), at('2026-12-20T15:00:00Z'))).toBe(false));
test('09:00 on the 1st', () => {
  expect(reminderDue(initialState(), at('2027-01-01T11:59:00Z'))).toBe(false);
  expect(reminderDue(initialState(), at('2027-01-01T12:00:00Z'))).toBe(true);
});
test('once a day, again the next day', ...);        // lastReminderDate '2027-01-01': false same day, true on the 2nd
test('quiet after sent or skipped', ...);           // months['2026-12'] set -> false
test('late start still reminds', ...);              // '2027-01-17T18:00:00Z' -> true
test('missed months', () => expect(missedMonths(initialState(), at('2027-03-01T12:00:00Z'))).toEqual(['2026-12', '2027-01']));
test('failed Telegram call is retried', async () => {
  // api.sendMessage throws once: tick rejects, lastReminderDate stays null; second tick delivers and sets it
});
```

- [ ] **Step 2: Run** — `npm test` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement `src/reminder.ts`.**
- [ ] **Step 4: Verify** — `npm test && npm run typecheck` — Expected: all pass.
- [ ] **Step 5: Implement `src/main.ts`.** Load env, `<dataDir>/config.json` and the state (fail fast on any error); build mailer, service and bot; run `tick` at start and every 60 s, catching and logging errors and skipping a tick while the previous one runs; skip ticks when `chatId` is 0; stop on `SIGINT` and `SIGTERM`; `await bot.start()`.
- [ ] **Step 6: Add deployment files.** Multi-stage `Dockerfile` on `node:22-slim` (`npm ci`, build, `npm ci --omit=dev` in the runtime stage, `USER node`, `CMD ["node","dist/main.js"]`). Compose: one service, `env_file: .env`, `./data:/app/data`, `restart: unless-stopped`. `.dockerignore` excludes `.env`, `data`, `node_modules`, `dist`, `.git`, `*.pdf`.
- [ ] **Step 7: Write `README.md`:** BotFather token; start with `TELEGRAM_CHAT_ID=0`, message the bot, read the ID from the log; 2-Step Verification and app password on the sending account; copy `config.example.json` to `data/config.json`; first run with `email.to` set to your own address; `docker compose up -d --build`; commands; `data/` must be owned by UID 1000 and backed up; check the host allows outbound SMTP.
- [ ] **Step 8: Verify the build** — `npm run build && node dist/main.js` — Expected: exits non-zero naming `TELEGRAM_BOT_TOKEN`. If Docker is available, `docker compose build` succeeds; if it is not, say so in the report.
- [ ] **Step 9: Commit** — `git commit -m "feat: add monthly reminders, entry point and Docker deployment"`

---

## Owner acceptance (needs real credentials)

1. Fill `.env` and `data/config.json`, with `email.to` set to the owner's own address.
2. Run the bot, `/invoice`, approve, and check the received email and PDF.
3. Set `email.to` to the client, delete `data/state.json` and `data/invoices/`, restart.

import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppConfig } from './config.js';
import { composeMessage, type Mailer, type MailMessage, type MailResult } from './mail.js';
import { renderInvoice, type InvoiceData } from './pdf.js';
import {
  dueDate, formatNumber, localNow, monthLabel, parseMoney, parseQuantity, previousMonth, totalCents,
} from './rules.js';
import { loadState, saveState } from './store.js';
import type { Draft, LocalDate, Month, State } from './types.js';

export interface Preview {
  draftId: string;
  issueDate: LocalDate;
  number: number;
  referenceMonth: Month;
  pdf: Buffer;
  message: MailMessage;
  warning: string | null;
  key: string; // identifies exactly what this preview shows
}

export type SendResult =
  | { kind: 'sent'; number: number; nextNumber: number }
  | { kind: 'stale'; preview: Preview }
  | { kind: 'rejected'; reason: string }
  | { kind: 'unknown' }
  | { kind: 'ignored' };

export type InputResult = { ok: true } | { ok: false; error: string } | null;

const MAX_DESCRIPTION = 200;
const newDraftId = () => randomBytes(4).toString('hex');

export class InvoiceService {
  readonly config: AppConfig;
  private sending = false;

  constructor(
    private readonly deps: { dataDir: string; config: AppConfig; from: string; mailer: Mailer; now: () => Date },
  ) {
    this.config = deps.config;
  }

  now(): Date {
    return this.deps.now();
  }

  state(): State {
    return loadState(this.deps.dataDir);
  }

  isSending(): boolean {
    return this.sending;
  }

  referenceMonth(draft: Draft): Month {
    return draft.referenceOverride ?? previousMonth(this.today().month);
  }

  warning(referenceMonth: Month): string | null {
    const record = this.state().months[referenceMonth];
    if (record?.status !== 'sent') return null;
    return `Reference month ${monthLabel(referenceMonth)} was already sent as ${formatNumber(record.number!)}.`;
  }

  startDraft(referenceOverride: Month | null): Draft {
    const state = this.state();
    if (this.locked(state)) throw new Error('A send is waiting for confirmation');
    state.draft = {
      id: newDraftId(),
      createdMonth: this.today().month,
      items: [],
      referenceOverride,
      step: 'confirmDefault',
      pendingItem: {},
      previewDate: null,
      previewKey: null,
    };
    this.save(state);
    return state.draft;
  }

  useDefault(draftId: string): boolean {
    return this.changeDraft(draftId, 'confirmDefault', (draft) => {
      draft.items = [{ ...this.config.defaultItem }];
      draft.step = 'addMore';
    });
  }

  changeItem(draftId: string): boolean {
    return this.changeDraft(draftId, 'confirmDefault', (draft) => {
      draft.items = [];
      draft.step = 'description';
    });
  }

  addAnother(draftId: string): boolean {
    return this.changeDraft(draftId, 'addMore', (draft) => {
      draft.step = 'description';
    });
  }

  defaultQuantity(draftId: string): boolean {
    return this.changeDraft(draftId, 'quantity', (draft) => this.addItem(draft, 1));
  }

  input(text: string): InputResult {
    const state = this.state();
    const draft = state.draft;
    if (!draft) return null;

    if (draft.step === 'description') {
      const description = text.trim();
      if (!description || description.length > MAX_DESCRIPTION) {
        return { ok: false, error: `Send a description of up to ${MAX_DESCRIPTION} characters.` };
      }
      draft.pendingItem = { description };
      draft.step = 'price';
    } else if (draft.step === 'price') {
      const cents = parseMoney(text);
      if (cents === null) {
        return { ok: false, error: 'Use a price like 1000, 1000,50 or 1000.50, without thousands separators.' };
      }
      draft.pendingItem.unitPriceCents = cents;
      draft.step = 'quantity';
    } else if (draft.step === 'quantity') {
      const quantity = parseQuantity(text);
      if (quantity === null) return { ok: false, error: 'Use a whole number, like 1 or 2.' };
      this.addItem(draft, quantity);
    } else {
      return null;
    }

    this.save(state);
    return { ok: true };
  }

  async preview(draftId: string): Promise<Preview | null> {
    const state = this.state();
    const draft = state.draft;
    if (!draft || draft.id !== draftId || draft.items.length === 0) return null;
    if (draft.step !== 'addMore' && draft.step !== 'preview') return null;
    const preview = await this.build(state.nextNumber, draft);
    return this.remember(preview) ? preview : null;
  }

  // `key` is the one on the preview the owner approved, so an older preview cannot send newer content.
  async send(draftId: string, previewDate: LocalDate, key: string): Promise<SendResult> {
    if (this.sending) return { kind: 'ignored' };
    const state = this.state();
    if (state.pendingSend) return { kind: 'unknown' };
    const draft = state.draft;
    if (!draft || draft.id !== draftId || draft.step !== 'preview') return { kind: 'ignored' };

    this.sending = true; // set before the first await so a second tap cannot pass
    try {
      const preview = await this.build(state.nextNumber, draft);
      if (preview.issueDate !== previewDate || draft.previewDate !== previewDate || preview.key !== key || draft.previewKey !== key) {
        this.remember(preview);
        return { kind: 'stale', preview };
      }

      const archive = join(this.deps.dataDir, 'invoices');
      mkdirSync(archive, { recursive: true });
      writeFileSync(
        join(archive, `${formatNumber(preview.number)}-${preview.message.attachment.filename}`),
        preview.pdf,
      );

      const before = this.state();
      before.pendingSend = {
        draftId,
        number: preview.number,
        referenceMonth: preview.referenceMonth,
        totalCents: totalCents(draft.items),
        startedAt: this.deps.now().toISOString(),
      };
      this.save(before);

      let result: MailResult;
      try {
        result = await this.deps.mailer(preview.message);
      } catch (error) {
        result = { kind: 'unknown', reason: String(error) };
      }

      if (result.kind === 'unknown') {
        console.error(`Send outcome unknown: ${result.reason}`);
        return { kind: 'unknown' };
      }
      if (result.kind === 'rejected') {
        const after = this.state();
        after.pendingSend = null;
        this.save(after);
        return { kind: 'rejected', reason: result.reason };
      }
      this.commit();
      return { kind: 'sent', number: preview.number, nextNumber: preview.number + 1 };
    } finally {
      this.sending = false;
    }
  }

  resolveUnknown(sent: boolean): boolean {
    const state = this.state();
    if (this.sending || !state.pendingSend) return false;
    if (sent) {
      this.commit();
    } else {
      state.pendingSend = null;
      this.save(state);
    }
    return true;
  }

  // Without an argument, skips the month that is due now.
  skip(requested?: Month): Month | null {
    const state = this.state();
    const due = previousMonth(this.today().month);
    const month = requested ?? due;
    if (this.locked(state) || month > due || state.months[month]?.status === 'sent') return null;
    state.months[month] = { status: 'skipped' };
    if (state.draft && this.referenceMonth(state.draft) === month) state.draft = null;
    this.save(state);
    return month;
  }

  cancel(): boolean {
    const state = this.state();
    if (this.locked(state) || !state.draft) return false;
    state.draft = null;
    this.save(state);
    return true;
  }

  setNumber(n: number): boolean {
    const state = this.state();
    if (this.locked(state) || !Number.isInteger(n) || n <= 0) return false;
    state.nextNumber = n;
    this.save(state);
    return true;
  }

  markReminded(date: LocalDate): void {
    const state = this.state();
    state.lastReminderDate = date;
    this.save(state);
  }

  expireDraft(): void {
    const state = this.state();
    const draft = state.draft;
    if (this.locked(state) || !draft || draft.referenceOverride) return;
    if (draft.createdMonth >= this.today().month) return;
    state.draft = null;
    this.save(state);
  }

  private today() {
    return localNow(this.deps.now());
  }

  private save(state: State): void {
    saveState(this.deps.dataDir, state);
  }

  private locked(state: State): boolean {
    return this.sending || state.pendingSend !== null;
  }

  private changeDraft(draftId: string, step: Draft['step'], change: (draft: Draft) => void): boolean {
    const state = this.state();
    if (!state.draft || state.draft.id !== draftId || state.draft.step !== step) return false;
    change(state.draft);
    this.save(state);
    return true;
  }

  private addItem(draft: Draft, quantity: number): void {
    const { description, unitPriceCents } = draft.pendingItem;
    draft.items.push({ description: description!, unitPriceCents: unitPriceCents!, quantity });
    draft.pendingItem = {};
    draft.step = 'addMore';
  }

  private async build(number: number, draft: Draft): Promise<Preview> {
    const issueDate = this.today().date;
    const referenceMonth = this.referenceMonth(draft);
    const data: InvoiceData = {
      number,
      referenceMonth,
      issueDate,
      dueDate: dueDate(issueDate),
      items: draft.items,
      issuer: this.config.issuer,
      issuedTo: this.config.issuedTo,
      paymentDetails: this.config.paymentDetails,
      contact: this.config.contact,
    };
    const pdf = await renderInvoice(data);
    const message = composeMessage(this.config, this.deps.from, data, pdf);
    const { attachment, ...envelope } = message;
    return {
      draftId: draft.id,
      issueDate,
      number,
      referenceMonth,
      pdf,
      message,
      warning: this.warning(referenceMonth),
      // The PDF bytes embed a creation time, so fingerprint its inputs instead.
      // Truncated to fit in Telegram's callback data.
      key: createHash('sha256').update(JSON.stringify({ data, envelope })).digest('hex').slice(0, 16),
    };
  }

  // Records what the owner is about to see, unless the draft changed while rendering.
  private remember(preview: Preview): boolean {
    const state = this.state();
    if (state.draft?.id !== preview.draftId) return false;
    state.draft.step = 'preview';
    state.draft.previewDate = preview.issueDate;
    state.draft.previewKey = preview.key;
    this.save(state);
    return true;
  }

  private commit(): void {
    const state = this.state();
    const pending = state.pendingSend!;
    state.nextNumber = pending.number + 1;
    state.months[pending.referenceMonth] = { status: 'sent', number: pending.number };
    state.history.push({
      number: pending.number,
      referenceMonth: pending.referenceMonth,
      totalCents: pending.totalCents,
      sentAt: this.deps.now().toISOString(),
    });
    if (state.draft?.id === pending.draftId) state.draft = null;
    state.pendingSend = null;
    this.save(state);
  }
}

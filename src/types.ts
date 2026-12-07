export type Month = string; // "2026-12"
export type LocalDate = string; // "2027-01-01"

export interface LineItem {
  description: string;
  unitPriceCents: number;
  quantity: number;
}

export interface Draft {
  id: string; // 8 hex chars
  createdMonth: Month; // local month the draft was started in
  items: LineItem[];
  referenceOverride: Month | null;
  step: 'confirmDefault' | 'description' | 'price' | 'quantity' | 'addMore' | 'preview';
  pendingItem: { description?: string; unitPriceCents?: number };
  previewDate: LocalDate | null;
  previewKey: string | null; // fingerprint of what the owner was shown
}

export interface PendingSend {
  draftId: string;
  number: number;
  referenceMonth: Month;
  totalCents: number;
  startedAt: string;
}

export interface State {
  nextNumber: number;
  months: Record<Month, { status: 'sent' | 'skipped'; number?: number }>; // keyed by reference month
  history: { number: number; referenceMonth: Month; totalCents: number; sentAt: string }[];
  draft: Draft | null;
  pendingSend: PendingSend | null;
  lastReminderDate: LocalDate | null;
}

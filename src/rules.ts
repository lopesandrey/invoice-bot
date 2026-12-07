import type { LineItem, LocalDate, Month } from './types.js';

export const TIME_ZONE = 'America/Sao_Paulo';

const MONTH_NAMES = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

const localFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
});

export function localNow(now: Date): { date: LocalDate; month: Month; hour: number } {
  const parts = Object.fromEntries(localFormat.formatToParts(now).map((p) => [p.type, p.value]));
  const month = `${parts.year}-${parts.month}`;
  return { date: `${month}-${parts.day}`, month, hour: Number(parts.hour) };
}

export function previousMonth(month: Month): Month {
  const [year, m] = month.split('-').map(Number);
  return m === 1 ? `${year - 1}-12` : `${year}-${String(m - 1).padStart(2, '0')}`;
}

function monthParts(month: Month): { name: string; year: string } {
  const [year, m] = month.split('-');
  return { name: MONTH_NAMES[Number(m) - 1], year };
}

export function monthLabel(month: Month): string {
  const { name, year } = monthParts(month);
  return `${name}/${year}`;
}

export function pdfFileName(month: Month): string {
  const { name, year } = monthParts(month);
  return `${name}-${year}.pdf`;
}

export function formatDate(date: LocalDate): string {
  const [year, month, day] = date.split('-');
  return `${month}/${day}/${year}`;
}

export function dueDate(issue: LocalDate): LocalDate {
  const fifth = `${issue.slice(0, 7)}-05`;
  return issue > fifth ? issue : fifth;
}

export function formatNumber(n: number): string {
  return String(n).padStart(5, '0');
}

export function formatMoney(cents: number): string {
  return `U$${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`;
}

export function totalCents(items: LineItem[]): number {
  return items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
}

// Thousands separators are refused on purpose: "1.000" must never be read as 1.00.
export function parseMoney(text: string): number | null {
  const match = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents > 0 ? cents : null;
}

export function parseQuantity(text: string): number | null {
  const match = /^\d{1,6}$/.exec(text.trim());
  const quantity = match ? Number(match[0]) : 0;
  return quantity > 0 ? quantity : null;
}

export function parseMonth(text: string): Month | null {
  const trimmed = text.trim();
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(trimmed) ? trimmed : null;
}

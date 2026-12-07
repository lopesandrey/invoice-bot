import type { Api } from 'grammy';
import { askSendOutcome, promptCurrentStep } from './bot.js';
import { localNow, monthLabel, previousMonth } from './rules.js';
import type { InvoiceService } from './service.js';
import { initialState } from './store.js';
import type { Month, State } from './types.js';

const REMINDER_HOUR = 9;

export function reminderDue(state: State, now: Date): boolean {
  const { date, month, hour } = localNow(now);
  if (hour < REMINDER_HOUR || state.lastReminderDate === date) return false;
  return state.pendingSend !== null || !state.months[previousMonth(month)];
}

// Months since the bot's first record that ended up neither sent nor skipped.
export function missedMonths(state: State, now: Date): Month[] {
  const [first] = Object.keys(initialState().months);
  const missed: Month[] = [];
  let month = previousMonth(previousMonth(localNow(now).month));
  while (month > first) {
    if (!state.months[month]) missed.unshift(month);
    month = previousMonth(month);
  }
  return missed;
}

export async function tick(deps: {
  service: InvoiceService;
  api: Api;
  chatId: number;
  now: () => Date;
}): Promise<void> {
  const { service, api, chatId, now } = deps;
  if (service.isSending()) return;
  service.expireDraft();

  const state = service.state();
  if (!reminderDue(state, now())) return;

  if (state.pendingSend) {
    await askSendOutcome(api, chatId, service);
  } else {
    const missed = missedMonths(state, now());
    if (missed.length > 0) {
      await api.sendMessage(
        chatId,
        `Not sent or skipped: ${missed.map(monthLabel).join(', ')}. Use /invoice ${missed[0]} or /skip ${missed[0]}.`,
      );
    }
    if (!state.draft) service.startDraft(null);
    else if (state.draft.step !== 'confirmDefault') await api.sendMessage(chatId, 'You have an unfinished invoice.');
    await promptCurrentStep(api, chatId, service);
  }

  // Recorded only after Telegram accepted everything, so a failure is retried.
  service.markReminded(localNow(now()).date);
}

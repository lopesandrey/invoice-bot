import { Bot, InlineKeyboard, InputFile, type Api, type BotConfig, type Context } from 'grammy';
import { formatMoney, formatNumber, monthLabel, parseMonth, previousMonth, localNow } from './rules.js';
import type { InvoiceService, Preview } from './service.js';
import type { LineItem } from './types.js';

const NO_LONGER_VALID = 'This button is no longer valid.';
const HELP = 'Commands: /invoice, /invoice 2027-01, /skip, /skip 2027-01, /cancel, /status, /setnumber 31';
const SENDING = 'A send is in progress.';

const itemLine = (item: LineItem) => `${item.description}, ${item.quantity} x ${formatMoney(item.unitPriceCents)}`;
const withWarning = (warning: string | null, text: string) => (warning ? `${warning}\n${text}` : text);

const sendKeyboard = (draftId: string, date: string, key: string) =>
  new InlineKeyboard().text('Send', `send:${draftId}:${date}:${key}`).text('Cancel', `cancel:${draftId}`);

async function sendPreview(api: Api, chatId: number, preview: Preview): Promise<void> {
  const { message } = preview;
  await api.sendDocument(chatId, new InputFile(preview.pdf, message.attachment.filename));
  const text = `From: ${message.from}\nTo: ${message.to}\nSubject: ${message.subject}\n\n${message.text}`;
  await api.sendMessage(chatId, withWarning(preview.warning, text), {
    reply_markup: sendKeyboard(preview.draftId, preview.issueDate, preview.key),
  });
}

export async function promptCurrentStep(api: Api, chatId: number, service: InvoiceService): Promise<void> {
  const state = service.state();
  const draft = state.draft;
  if (!draft) return;
  const say = (text: string, keyboard?: InlineKeyboard) =>
    api.sendMessage(chatId, text, keyboard ? { reply_markup: keyboard } : {});

  switch (draft.step) {
    case 'confirmDefault': {
      const month = service.referenceMonth(draft);
      const text = `Time for invoice ${formatNumber(state.nextNumber)} (${monthLabel(month)}).\n${itemLine(service.config.defaultItem)}`;
      await say(
        withWarning(service.warning(month), text),
        new InlineKeyboard()
          .text('Use this', `use:${draft.id}`)
          .text('Change', `change:${draft.id}`)
          .text('Skip month', `skip:${draft.id}`),
      );
      return;
    }
    case 'description':
      await say('Item description?');
      return;
    case 'price':
      await say('Unit price in U$?');
      return;
    case 'quantity':
      await say('Quantity?', new InlineKeyboard().text('1', `qty1:${draft.id}`));
      return;
    case 'addMore':
      await say(
        `${draft.items.map(itemLine).join('\n')}\nAdd another item?`,
        new InlineKeyboard().text('Yes', `more:${draft.id}`).text('No', `done:${draft.id}`),
      );
      return;
    case 'preview': {
      const preview = await service.preview(draft.id);
      if (preview) await sendPreview(api, chatId, preview);
    }
  }
}

export async function askSendOutcome(api: Api, chatId: number, service: InvoiceService): Promise<void> {
  const pending = service.state().pendingSend;
  if (!pending) return;
  await api.sendMessage(
    chatId,
    `I cannot tell whether invoice ${formatNumber(pending.number)} went out. Check Gmail's Sent folder. Was it sent?`,
    {
      reply_markup: new InlineKeyboard()
        .text('Yes', `sent:yes:${pending.draftId}`)
        .text('No', `sent:no:${pending.draftId}`),
    },
  );
}

export function createBot(deps: {
  token: string;
  chatId: number;
  service: InvoiceService;
  botInfo?: BotConfig<Context>['botInfo'];
}): Bot {
  const { chatId, service } = deps;
  const bot = new Bot(deps.token, deps.botInfo ? { botInfo: deps.botInfo } : {});
  const prompt = () => promptCurrentStep(bot.api, chatId, service);

  // Handles the cases where the draft cannot be touched. Returns true if it replied.
  const blocked = async (): Promise<boolean> => {
    if (service.isSending()) {
      await bot.api.sendMessage(chatId, SENDING);
      return true;
    }
    if (service.state().pendingSend) {
      await askSendOutcome(bot.api, chatId, service);
      return true;
    }
    return false;
  };

  const skip = async (requested?: string) => {
    const month = service.skip(requested);
    await bot.api.sendMessage(
      chatId,
      month
        ? `Skipped ${monthLabel(month)}. The next number stays ${formatNumber(service.state().nextNumber)}.`
        : 'Nothing to skip.',
    );
  };

  bot.use(async (ctx, next) => {
    if (ctx.chat?.id !== chatId) {
      console.log(`Ignored message from chat ${ctx.chat?.id}`);
      return;
    }
    await next();
  });

  bot.command('invoice', async (ctx) => {
    const argument = ctx.match.trim();
    const month = argument ? parseMonth(argument) : null;
    if (argument && !month) {
      await ctx.reply('Usage: /invoice or /invoice 2027-01');
      return;
    }
    if (await blocked()) return;
    service.startDraft(month);
    await prompt();
  });

  bot.command('skip', async (ctx) => {
    const argument = ctx.match.trim();
    const month = argument ? parseMonth(argument) : null;
    if (argument && !month) {
      await ctx.reply('Usage: /skip or /skip 2027-01');
      return;
    }
    if (await blocked()) return;
    await skip(month ?? undefined);
  });

  bot.command('cancel', async (ctx) => {
    if (await blocked()) return;
    await ctx.reply(service.cancel() ? 'Draft discarded.' : 'Nothing to cancel.');
  });

  bot.command('status', async (ctx) => {
    const state = service.state();
    const month = previousMonth(localNow(service.now()).month);
    await ctx.reply(
      `Next number: ${formatNumber(state.nextNumber)}\n${monthLabel(month)}: ${state.months[month]?.status ?? 'pending'}`,
    );
  });

  bot.command('setnumber', async (ctx) => {
    const argument = ctx.match.trim();
    const number = /^\d{1,9}$/.test(argument) ? Number(argument) : 0;
    if (number <= 0) {
      await ctx.reply('Usage: /setnumber 31');
      return;
    }
    if (await blocked()) return;
    service.setNumber(number);
    await ctx.reply(`Next number: ${formatNumber(number)}`);
    if (service.state().draft?.step === 'preview') await prompt();
  });

  bot.on('message:text', async (ctx) => {
    const text = ctx.message.text;
    const result = text.startsWith('/') ? null : service.input(text);
    if (!result) {
      await ctx.reply(HELP);
      return;
    }
    if (!result.ok) await ctx.reply(result.error);
    await prompt();
  });

  bot.on('callback_query:data', async (ctx) => {
    // Telegram refuses to answer old queries; that must not stop the action.
    await ctx.answerCallbackQuery().catch(() => {});
    const invalid = () => bot.api.sendMessage(chatId, NO_LONGER_VALID);
    const [action, first, second, third = ''] = ctx.callbackQuery.data.split(':');

    if (action === 'sent') {
      const sent = first === 'yes';
      if (service.state().pendingSend?.draftId !== second || !service.resolveUnknown(sent)) {
        await invalid();
      } else if (sent) {
        await ctx.reply(`Recorded as sent. Next number: ${formatNumber(service.state().nextNumber)}.`);
      } else {
        await prompt();
      }
      return;
    }

    const draftId = first;
    const next = async (changed: boolean) => {
      if (changed) await prompt();
      else await invalid();
    };

    switch (action) {
      case 'use':
        return next(service.useDefault(draftId));
      case 'change':
        return next(service.changeItem(draftId));
      case 'more':
        return next(service.addAnother(draftId));
      case 'qty1':
        return next(service.defaultQuantity(draftId));
      case 'done': {
        const preview = await service.preview(draftId);
        if (preview) await sendPreview(bot.api, chatId, preview);
        else await invalid();
        return;
      }
      case 'skip': {
        const draft = service.state().draft;
        if (draft?.id !== draftId) await invalid();
        else if (!(await blocked())) await skip(service.referenceMonth(draft));
        return;
      }
      case 'cancel':
        if (service.state().draft?.id !== draftId) await invalid();
        else if (!(await blocked())) {
          service.cancel();
          await ctx.reply('Draft discarded.');
        }
        return;
      case 'send': {
        const result = await service.send(draftId, second, third);
        if (result.kind === 'sent') {
          await ctx.reply(`Sent. Next number: ${formatNumber(result.nextNumber)}.`);
        } else if (result.kind === 'stale') {
          await ctx.reply('The date or invoice details changed. Here is the new preview.');
          await sendPreview(bot.api, chatId, result.preview);
        } else if (result.kind === 'rejected') {
          await ctx.reply(`Gmail refused the message: ${result.reason}\nThe draft is kept.`, {
            reply_markup: sendKeyboard(draftId, second, third),
          });
        } else if (result.kind === 'unknown') {
          await askSendOutcome(bot.api, chatId, service);
        } else {
          await invalid();
        }
        return;
      }
      default:
        await invalid();
    }
  });

  bot.catch((error) => {
    console.error(`Update ${error.ctx.update.update_id} failed: ${(error.error as Error).message}`);
  });

  return bot;
}

import { join } from 'node:path';
import { askSendOutcome, createBot } from './bot.js';
import { loadConfig, loadEnv } from './config.js';
import { createGmailTransport, createMailer } from './mail.js';
import { tick } from './reminder.js';
import { InvoiceService } from './service.js';

const TICK_MS = 60_000;

async function main(): Promise<void> {
  const env = loadEnv(process.env);
  const config = loadConfig(join(env.dataDir, 'config.json'), process.env);
  const now = () => new Date();
  const service = new InvoiceService({
    dataDir: env.dataDir,
    config,
    from: env.gmailUser,
    mailer: createMailer(createGmailTransport(env.gmailUser, env.gmailAppPassword)),
    now,
  });
  service.state(); // fail fast on a corrupt state file

  const bot = createBot({ token: env.telegramToken, chatId: env.chatId, service });
  process.once('SIGINT', () => bot.stop());
  process.once('SIGTERM', () => bot.stop());

  let timer: NodeJS.Timeout | undefined;
  let running = false;
  const runTick = async () => {
    if (running) return;
    running = true;
    try {
      await tick({ service, api: bot.api, chatId: env.chatId, now });
    } catch (error) {
      console.error(`Reminder failed, will retry: ${(error as Error).message}`);
    } finally {
      running = false;
    }
  };

  try {
    await bot.start({
      onStart: async () => {
        if (env.chatId === 0) {
          console.log('TELEGRAM_CHAT_ID is 0: message the bot and read your chat ID here. Reminders are off.');
          return;
        }
        console.log('Invoice bot started');
        // An interrupted send must be asked about right away, whatever the hour.
        void askSendOutcome(bot.api, env.chatId, service).catch((error) =>
          console.error(`Could not ask about the last send: ${(error as Error).message}`),
        );
        void runTick();
        timer = setInterval(runTick, TICK_MS);
      },
    });
  } finally {
    clearInterval(timer);
  }
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exit(1);
});

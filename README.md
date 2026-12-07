# invoice-bot

A single-user Telegram bot that reminds you to send your monthly invoice, builds
the PDF and emails it from your Gmail account after you approve a preview.

## Setup

1. **Telegram bot.** Talk to [@BotFather](https://t.me/BotFather), send
   `/newbot` and copy the token.
2. **Gmail app password.** On the account that will send the invoices, turn on
   2-Step Verification, then create an app password.
3. **Files.**
   ```bash
   cp .env.example .env
   mkdir -p data
   cp config.example.json data/config.json   # skip if data/config.json already exists
   ```
   Fill in both. `.env` holds the credentials. `data/config.json` holds everything
   about the invoice: issuer, client, payment and contact blocks, recipient, email
   text and the default item (no thousands separators in the price).
4. **Chat ID.** Start the bot with `TELEGRAM_CHAT_ID=0`, send your bot any
   message, and copy the number from the log line
   `Ignored message from chat <id>`. Put it in `.env` and restart.

## First run

Test with your own address before the client sees anything:

1. Set `email.to` in `data/config.json` to your own address.
2. Start the bot, send `/invoice`, approve, and check the email and PDF.
3. Set `email.to` to the client, delete `data/state.json` and `data/invoices/`
   (so the test does not count), and restart.

## Running

With Docker:

```bash
docker compose up -d --build
docker compose logs -f
```

Without Docker (Node 22.12 or newer):

```bash
npm ci
npm run build
npm start
```

Run only one copy at a time: Telegram allows a single poller per bot, and each
copy has its own invoice numbering.

## Commands

| Command | Effect |
|---|---|
| `/invoice` | Start the current invoice now |
| `/invoice 2027-01` | Start an invoice for a specific reference month |
| `/skip` | Stop reminders for this month |
| `/skip 2027-01` | Mark a missed month as skipped |
| `/cancel` | Discard the draft |
| `/status` | Next number and this month's status |
| `/setnumber 31` | Fix the next number |

The reminder arrives at 09:00 (America/Sao_Paulo) on the 1st and repeats daily
until the invoice is sent or the month is skipped.

## Data

`data/` holds your configuration, the numbering state and every sent PDF. Back it
up, together with `.env`. Both are ignored by git. With Docker, `data/` must be
writable by UID 1000.

The host must allow outbound SMTP to `smtp.gmail.com` (some providers block it).

## Development

```bash
npm test
npm run typecheck
```

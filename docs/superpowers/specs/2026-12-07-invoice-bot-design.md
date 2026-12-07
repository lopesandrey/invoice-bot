# Invoice bot: design

Date: 2026-12-07
Status: approved

## Intent

Every month the owner edits an invoice by hand (number, reference month, dates,
service) and emails it from their Gmail account. The bot does that work, reminds
the owner on the 1st, and talks to them through Telegram. It has a single user.

## Goals

- Remind on the 1st of each month and keep reminding until the invoice is sent
  or the month is skipped.
- Offer a default line item that can be accepted with one tap, changed, or
  extended with more items.
- Generate a PDF that looks like the current invoice.
- Email it from the owner's Gmail, only after the owner approves a preview.

## Non-goals

Multiple clients or users, a web interface, payment tracking, accounting or tax
features, other currencies, editing the invoice layout from Telegram.

## Anti-goals

- Sending without explicit approval.
- Sending the same invoice twice.
- Skipping or reusing an invoice number.
- Committing bank details, company registration data or credentials.

## Approaches

| Approach | Trade-off |
|---|---|
| **A. Always-on Docker container (chosen)** | No domain or open port, state is a local file. Needs a machine that stays on. |
| B. Serverless on Vercel | No machine to maintain. Needs a protected public endpoint, a scheduler and an external database. |

The owner chose A.

## Constraints

- TypeScript on Node, run with Docker Compose, `restart: unless-stopped`.
- Telegram long polling.
- Gmail SMTP with an app password (requires 2-Step Verification).
- Code, bot messages and email text are in English.
- The host is not chosen yet. Development and testing happen on the owner's PC.
  Check that the final host allows outbound SMTP.

## Invoice rules

| Field | Rule |
|---|---|
| Number | Previous + 1, five digits (`00027`). The first one the bot sends is 00027. |
| Reference month | Month before the send date, as `december/2026`. |
| Issue date | Day the email is sent, `MM/DD/YYYY`. |
| Due date | Day 5 of the send month. If the send date is after day 5, the issue date. |
| Default item | Software Development, quantity 1, U$1000,00 |
| Money | `U$1000,00`: no thousands separator, comma for decimals. |
| File name | `december-2026.pdf` |

Issuer, client, payment details and contact block are fixed values from
configuration.

## Email

- From the owner's business Gmail account (`GMAIL_USER`) to the client
  (`email.to` in configuration), with the PDF attached.
- The same address is the e-mail shown in the invoice's CONTACT INFORMATION.
- Subject: `Invoice - december/2026`
- Body (proposed, editable in configuration):

```
Hello,

Please find attached invoice 00027 for december/2026.
Total: U$1000,00
Due date: 01/05/2027

Best regards,
{sender name}
```

## Conversation

```
Bot: Time for invoice 00027 (december/2026).
     Software Development, 1 x U$1000,00
     [Use this] [Change] [Skip month]
You: Use this
Bot: Add another item?  [Yes] [No]
You: No
Bot: <PDF> + From, To, Subject, Body
     [Send] [Cancel]
You: Send
Bot: Sent. Next number: 00028.
```

- **Change** and **Add another item** ask for description, unit price and
  quantity (default 1). Prices accept `1000`, `1000,50` and `1000.50`.
- A changed item applies to this invoice only. The default stays as configured.
- The bot answers only the configured chat ID and ignores everyone else.

Commands:

| Command | Effect |
|---|---|
| `/invoice` | Start the current month's invoice now. |
| `/invoice 2027-01` | Start an invoice for a specific reference month (a missed one). |
| `/skip` | Stop reminders for this month. The number does not advance. |
| `/cancel` | Discard the draft. |
| `/status` | Next number and whether this month is sent, skipped or pending. |
| `/setnumber 31` | Fix the next number, for example after sending one by hand. |

## Reminders

- 09:00 America/Sao_Paulo on the 1st, then daily at 09:00 until sent or skipped.
- If the bot was off at that time, it reminds when it starts.
- December 2026 counts as already done (00026 was sent by hand). The first
  reminder is on 2027-01-01.
- If a month ends neither sent nor skipped, the next reminder says so.

## Safety of sending

- One draft at a time, saved to disk so a restart does not lose it.
- A draft approved on a later day than its preview gets a new PDF and a new
  preview, because the issue date changed.
- Tapping **Send** twice sends once.
- The bot records "sending" before it contacts Gmail. The number advances only
  after Gmail accepts the message.
- If Gmail clearly rejects the message, the bot reports it and keeps the draft.
- If the outcome is unknown (timeout, crash during send), the bot does not
  retry. It asks the owner to check Gmail's Sent folder and answer whether the
  email went out.

## Storage and configuration

| What | Where | In git |
|---|---|---|
| Telegram token, chat ID, Gmail user, app password | `.env` | No |
| Issuer, client, payment details, contact, recipient, default item, email text | `data/config.json` | No |
| Next number, month status, draft, history | `data/state.json`, written atomically | No |
| Sent PDFs | `data/invoices/` | No |
| Examples with fake data | `.env.example`, `config.example.json` | Yes |

`data/` is a mounted volume.

## PDF layout

A4, one page for a normal invoice, matching the November 2026 invoice (kept
outside the repository because it holds bank details): top rule with a large
letter-spaced "INVOICE" on the right; number and dates block; ISSUER; ISSUED TO;
PAYMENT DETAILS; table with DESCRIPTION, UNIT PRICE, QTY, TOTAL; grand total;
CONTACT INFORMATION aligned right. Font: Open Sans, embedded. Long descriptions
wrap, and many items continue on a second page.

## Testing

- Unit tests for numbering, reference month, dates, money parsing and format,
  and the send state transitions.
- Compare a generated November invoice with the original by eye.
- First real run sends to the owner's own address before switching to the
  client's.

## Setup the owner does

1. Create the bot with BotFather and copy the token.
2. Send the bot a message so the chat ID can be read.
3. Turn on 2-Step Verification and create a Gmail app password.
4. Fill in `.env` and `data/config.json`.

## Left to the builder

Libraries (grammY, pdfkit and nodemailer are the suggested ones), module layout,
scheduler and test runner.

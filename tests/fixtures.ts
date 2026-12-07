import type { AppConfig } from '../src/config.js';
import type { InvoiceData } from '../src/pdf.js';

export const config: AppConfig = {
  issuer: ['ACME DEV LTDA', '00.000.000/0001-00', '1 Example Street, Sample City'],
  issuedTo: ['Client Co LTDA', '11.111.111/0001-11', '2 Example Avenue, Sample City'],
  paymentDetails: ['Account type: Checking', 'Account number: 000000000', 'Bank name: Example Bank'],
  contact: { email: 'sender@example.com', phone: '+00 00 000000000' },
  email: {
    to: 'client@example.com',
    senderName: 'Sam Sender',
    body: 'Hello,\n\nPlease find attached invoice {number} for {referenceMonth}.\nTotal: {total}\nDue date: {dueDate}\n\nBest regards,\n{senderName}',
  },
  defaultItem: { description: 'Software Development', unitPriceCents: 100000, quantity: 1 },
};

export const data: InvoiceData = {
  number: 27,
  referenceMonth: '2026-12',
  issueDate: '2027-01-01',
  dueDate: '2027-01-05',
  items: [config.defaultItem],
  issuer: config.issuer,
  issuedTo: config.issuedTo,
  paymentDetails: config.paymentDetails,
  contact: config.contact,
};

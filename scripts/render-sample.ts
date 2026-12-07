// Renders a sample invoice to compare the layout by eye.
// Usage: npx tsx --env-file=.env scripts/render-sample.ts <config.json> <output.pdf>
import { writeFileSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { renderInvoice } from '../src/pdf.js';

const [configPath, outputPath] = process.argv.slice(2);
if (!configPath || !outputPath) throw new Error('Usage: render-sample.ts <config.json> <output.pdf>');

const config = loadConfig(configPath, process.env);
writeFileSync(
  outputPath,
  await renderInvoice({
    number: 26,
    referenceMonth: '2026-11',
    issueDate: '2026-12-05',
    dueDate: '2026-12-05',
    items: [config.defaultItem],
    issuer: config.issuer,
    issuedTo: config.issuedTo,
    paymentDetails: config.paymentDetails,
    contact: config.contact,
  }),
);
console.log(`Wrote ${outputPath}`);

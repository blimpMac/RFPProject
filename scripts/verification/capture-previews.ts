import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { renderEmailPreview } from '../../server/email/templates.js';

const outputDirectory = 'artifacts';
await mkdir(outputDirectory, { recursive: true });
const browser = await chromium.launch();
try {
  const emailPage = await browser.newPage({
    viewport: { width: 760, height: 900 },
    deviceScaleFactor: 1,
  });
  const email = renderEmailPreview(
    'supervisor_review',
    process.env.SITE_URL || 'https://greenlight-rfp.vercel.app',
  );
  await emailPage.setContent(email.html, { waitUntil: 'load' });
  await emailPage.screenshot({ path: `${outputDirectory}/email-preview.png`, fullPage: true });
  const websitePage = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
  });
  await websitePage.route('**/api/public-config', (route) =>
    route.fulfill({
      json: {
        ok: true,
        options: { departments: ['Finance'], requestTypes: ['Trade Suppliers'] },
        approvers: [{ department: 'Finance', approver_name: 'Finance Head, Operations Head' }],
        limits: { maxFiles: 10, maxSizeMb: 10 },
      },
    }),
  );
  await websitePage.route('**/api/submissions/start', (route) =>
    route.fulfill({
      json: {
        requestId: 'request-preview',
        rfpNumber: 'RFP-0248',
        trackingToken: 'private-preview-tracking-token',
        uploads: [],
      },
    }),
  );
  await websitePage.route('**/api/submissions/finalize', (route) =>
    route.fulfill({ json: { rfpNumber: 'RFP-0248' } }),
  );
  await websitePage.goto('http://127.0.0.1:4173/');
  await websitePage.getByLabel('Requestor full name').fill('Juan Dela Cruz');
  await websitePage.getByLabel('Requestor Email').fill('juan@example.com');
  await websitePage
    .getByRole('combobox', { name: 'Company' })
    .selectOption('Greenlight Power Inc.');
  await websitePage.getByLabel('Department').selectOption('Finance');
  await websitePage.getByRole('button', { name: 'Continue', exact: true }).click();
  await websitePage.getByLabel('SOF #').fill('SOF10248');
  await websitePage.getByLabel('Payment type').selectOption('Trade Suppliers');
  await websitePage.getByLabel('Type of request').selectOption('Regular');
  await websitePage.getByLabel('Supplier / Payee').fill('Sample Industrial Supplies');
  await websitePage.getByLabel('Amount (PHP)').fill('48750');
  await websitePage.getByLabel('Date needed').fill('2026-10-30');
  await websitePage
    .getByLabel('Purpose / Description')
    .fill('Replacement parts and preventive maintenance materials.');
  const next = websitePage.getByRole('button', { name: 'Continue', exact: true });
  const review = websitePage.getByRole('button', { name: 'Review changes', exact: true });
  await next.click();
  await review.click();
  await websitePage.getByRole('button', { name: 'Edit Payment details' }).click();
  await next.click();
  await review.click();
  await websitePage.getByRole('button', { name: 'Confirm and submit' }).click();
  await websitePage.getByRole('heading', { name: 'Request received' }).waitFor();
  await websitePage.waitForTimeout(700);
  await websitePage.screenshot({ path: `${outputDirectory}/request-success.png`, fullPage: true });
  console.log(
    JSON.stringify(
      {
        ok: true,
        files: [`${outputDirectory}/email-preview.png`, `${outputDirectory}/request-success.png`],
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}

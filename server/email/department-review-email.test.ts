import { paymentStages } from '../../shared/domain/payment-progress.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { emailTemplateKeys, renderEmail, renderEmailPreview } from './templates.ts';

const request = {
  rfp_number: 'RFP-0248',
  requestor_name: 'Juan Dela Cruz',
  requestor_email: 'juan@example.com',
  company: 'Greenlight Power Inc.',
  department: 'Operations',
  project_class: 'Maintenance',
  rfp_type: 'Supplier Payment',
  supplier_payee: 'Vendor',
  amount: 1500,
  required_payment_date: '2026-11-15',
  purpose_description: 'Site maintenance supplies',
};

const url = 'https://greenlight-rfp.vercel.app/';

test('department approval messages offer only Finance handoff or requestor correction', () => {
  const email = renderEmail(
    'supervisor_review',
    request,
    { reviewToken: 'secure-department-token' },
    url,
    [],
  );
  for (const action of ['approve', 'return']) {
    assert.ok(
      email.html.includes(
        `https://greenlight-rfp.vercel.app/review/secure-department-token?action=${action}`,
      ),
      `Missing review button ${action}`,
    );
  }
  assert.match(email.html, />Approve and send to Finance<\/a>/);
  assert.doesNotMatch(email.html, />Reject<\/a>/);
  assert.match(email.html, />Return to Requestor<\/a>/);
  assert.doesNotMatch(email.html, />Open secure review<\/a>/);
  assert.match(email.html, /confirm your choice/i);
  assert.match(
    email.html,
    />Approve and send to Finance<\/a><\/td><td[^>]*>.*>Return to Requestor<\/a><\/td><\/tr>/,
  );
});

test('empty review token does not generate a fake approval link', () => {
  const email = renderEmail('supervisor_review', request, {}, url, []);
  assert.doesNotMatch(email.html, /href="[^"]*\/review\//);
  assert.match(email.html, /No active review link was included/);
});

test('emailed preview clearly disables sample approval buttons and invalid links', () => {
  const email = renderEmailPreview('supervisor_review', url);
  assert.match(email.html, /DEMO PREVIEW ONLY/);
  assert.match(email.html, /Return to Requestor/);
  assert.doesNotMatch(email.html, /href="[^"]*\/review\/preview-only-not-valid/);
});

test('review links are correctly normalized without double slash', () => {
  const email = renderEmail('supervisor_review', request, { reviewToken: 'a+b/c' }, url, []);
  assert.match(email.html, /\/review\/a%2Bb%2Fc\?action=approve/);
});

test('reject and return notifications clearly describe different outcomes', () => {
  const rejected = renderEmail(
    'department_rejected',
    request,
    { remarks: 'Outside policy' },
    url,
    [],
  );
  const returned = renderEmail(
    'department_returned',
    request,
    { remarks: 'Correct the invoice number' },
    url,
    [],
  );
  assert.match(rejected.html, /not approved/i);
  assert.doesNotMatch(rejected.html, /resubmit it using the same RFP number/i);
  assert.match(returned.html, /returned for correction/i);
  assert.match(returned.html, /resubmit it using the same RFP number/i);
});

test('requestor return email includes the one-time resubmission invitation', () => {
  const email = renderEmail(
    'department_returned',
    request,
    { remarks: 'Correct the invoice details', resubmissionToken: 'secure-resubmission-token' },
    url,
    [],
  );
  assert.ok(
    email.html.includes(
      'https://greenlight-rfp.vercel.app/resubmit?access=secure-resubmission-token',
    ),
  );
  assert.match(email.html, /separate resubmission page/i);
  assert.match(email.html, /expires in 7 days and can be used once/i);
  assert.match(email.html, /RFP number, CA number, or RF number/i);
});

test('Finance return to the requestor includes remarks and the resubmission invitation', () => {
  const email = renderEmail(
    'finance_returned_to_requestor',
    request,
    {
      remarks: 'Replace the invoice and attach the signed quotation.',
      resubmissionToken: 'finance-resubmission-token',
    },
    url,
    [],
  );
  assert.match(email.html, /Finance returned this request directly to you/i);
  assert.match(email.html, /pre[- ]filled/i);
  assert.match(email.html, /Replace the invoice and attach the signed quotation/);
  assert.match(email.html, /resubmit the same reference for Department Head approval/i);
  assert.ok(email.html.includes(`${url}resubmit?access=finance-resubmission-token`));
});

test('every email template keeps table rows structurally valid', () => {
  for (const template of emailTemplateKeys) {
    const html = renderEmailPreview(template, url).html;
    const stack: string[] = [];
    for (const match of html.matchAll(/<\/?(table|tbody|tr|td)\b[^>]*>/giu)) {
      const tag = match[1].toLowerCase();
      if (!match[0].startsWith('</')) {
        stack.push(tag);
        continue;
      }
      assert.equal(stack.pop(), tag, `${template} has malformed ${tag} nesting`);
    }
    assert.deepEqual(stack, [], `${template} has unclosed table markup`);
    assert.doesNotMatch(html, /<\/table>\s*<tr\b/iu, `${template} has a row outside a table`);
  }
});

test('digital RFP receipt uses the full email column without orphan rows', () => {
  const email = renderEmailPreview('processing_started', url);
  assert.match(email.html, /REQUEST FOR PAYMENT \(RFP\)/);
  assert.match(email.html, /table-layout:fixed/);
  assert.doesNotMatch(email.html, /<\/table>\s*<tr\b/iu);
});
test('email branding follows the selected company without combined Greenlight and Gemcor branding', () => {
  const greenlight = renderEmail('submission_received', request, {}, url, []);
  assert.match(greenlight.html, /\/brands\/greenlight-power\.png/);
  assert.match(greenlight.html, /Greenlight Power Inc\./);
  assert.doesNotMatch(greenlight.html, /GREENLIGHT POWER\s*&times;\s*GEMCOR/i);

  const gemcor = renderEmail(
    'submission_received',
    { ...request, company: 'Greenmetal Electric Manufacturing Corp.' },
    {},
    url,
    [],
  );
  assert.match(gemcor.html, /\/brands\/gemcor\.png/);
  assert.match(gemcor.html, /Greenmetal Electric Manufacturing Corp\./);
  assert.doesNotMatch(gemcor.html, /GREENLIGHT POWER\s*&times;\s*GEMCOR/i);
});

test('one private tracking link covers informational status changes without suppressing action links', async () => {
  const { coveredByTrackingEmail } = await import('./tracking-policy.ts');
  const recipient = 'requestor@example.test';
  for (const event of [
    'department_rejected',
    'check_released',
    'payment_completed',
    'liquidation_approved',
  ]) {
    assert.equal(coveredByTrackingEmail(event, recipient.toUpperCase(), recipient), true);
    assert.equal(coveredByTrackingEmail(event, 'finance@example.test', recipient), false);
  }
  for (const event of [
    'submission_received',
    'department_approved',
    'processing_started',
    'payment_progress',
    'supervisor_review',
    'finance_review_required',
    'department_returned',
    'finance_returned_to_requestor',
    'documentation_required',
    'liquidation_required',
    'liquidation_returned',
  ])
    assert.equal(coveredByTrackingEmail(event, recipient, recipient), false);
  const mail = renderEmail(
    'submission_received',
    request,
    { trackingToken: 'test-reference' },
    url,
    [],
  );
  assert.equal(mail.html.split('/track/test-reference').length, 2);
  assert.match(mail.html, /15 seconds/);
});

test('department approval sends instructions and a private print link with a legacy fallback', async () => {
  const { directNotice } = await import('./tracking-policy.ts');
  const mail = renderEmail(
    'department_approved',
    request,
    { trackingToken: 'private-test' },
    url,
    [],
  );
  assert.match(mail.subject, /approved by Department Head/);
  assert.match(mail.html, /Print your RFP and submit the hard copy to Finance/);
  assert.match(mail.html, /greenlight-rfp.vercel.app\/track\/private-test/);
  assert.match(renderEmail('department_approved', request, {}, url, []).html, /submission email/);
  for (const key of ['department_approved', 'processing_started', 'payment_progress'])
    assert.ok(directNotice(key));
  assert.ok(!directNotice('supervisor_review'));
});

test('every payment milestone uses the event time in Manila and excludes private fields', async () => {
  const { paymentStages } = await import('../../shared/domain/payment-progress.ts');
  for (const stage of paymentStages) {
    const mail = renderEmail(
      'payment_progress',
      request,
      { stage, at: '2026-12-29T05:06:08Z', remarks: 'internal note', trackingToken: 'secret' },
      url,
      [],
    );
    assert.ok(mail.subject.includes(stage));
    assert.ok(mail.html.includes(stage));
    assert.match(mail.html, /1:06:08\s*PM.*Manila/i);
    assert.doesNotMatch(mail.html, /secret|internal note|\/track\/|\/review\//);
  }
});

test('IT previews render every payment stage with Manila time and default to For Deposit', () => {
  assert.equal(renderEmailPreview('payment_progress', url).subject, 'RFP-0248 · For Deposit');
  for (const stage of paymentStages) {
    const sample = renderEmailPreview('payment_progress', url, stage);
    assert.equal(sample.subject, `RFP-0248 · ${stage}`);
    assert.ok(sample.html.includes(`<strong>${stage}</strong>`));
    assert.match(sample.html, /Manila time/);
    assert.doesNotMatch(sample.html, /preview-only-not-valid/);
  }
});

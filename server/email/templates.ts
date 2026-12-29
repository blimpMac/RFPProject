import type { PaymentStage } from '../../shared/domain/payment-progress.js';
type RequestRecord = Record<string, unknown>;
export type EmailAttachmentLink = { name: string; url?: string; cid?: string };
export const emailTemplateKeys = [
  'submission_received',
  'supervisor_review',
  'department_approved',
  'department_rejected',
  'department_returned',
  'finance_review_required',
  'finance_head_review_required',
  'finance_head_rejected',
  'hard_copy_verification_required',
  'processing_started',
  'payment_progress',
  'finance_returned',
  'finance_returned_to_requestor',
  'documentation_required',
  'check_released',
  'payment_completed',
  'liquidation_required',
  'liquidation_submitted',
  'liquidation_approved',
  'liquidation_returned',
] as const;
export type EmailTemplateKey = (typeof emailTemplateKeys)[number];

const money = (value: unknown) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(Number(value || 0));
const formatManilaDate = (value: unknown) => {
  if (typeof value !== 'string' || !value.trim()) return 'To be confirmed';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'To be confirmed';
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
};
const escape = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[character]!,
  );
const row = (label: string, value: unknown) =>
  `<tr><td style="padding:8px 7px;color:#667085;width:38%;border-bottom:1px solid #edf0f3">${escape(label)}</td><td style="padding:8px 7px;font-weight:600;border-bottom:1px solid #edf0f3">${escape(value)}</td></tr>`;
const button = (label: string, url: string, color = '#1f6f4a') =>
  `<a href="${escape(url)}" style="display:inline-block;background:${color};color:#fff;text-decoration:none;padding:12px 18px;border-radius:7px;font-weight:700">${escape(label)}</a>`;
const actionButton = (label: string, url: string, color: string) =>
  `<a href="${escape(url)}" style="display:block;background:${color};color:#fff;text-decoration:none;padding:12px 8px;border-radius:7px;font-size:13px;line-height:18px;font-weight:700;text-align:center;white-space:nowrap">${escape(label)}</a>`;
const summaryRows = (request: RequestRecord) =>
  `${row('RFP number', request.rfp_number)}${row('Requestor', request.requestor_name)}${row('Company', request.company || 'Not recorded')}${row('Department', request.department)}${row('Supplier / Payee', request.supplier_payee)}${row('Amount', money(request.amount))}${row('Required payment date', request.required_payment_date)}`;
const summary = (request: RequestRecord) =>
  `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;margin:22px 0;border-collapse:collapse;background:#f8fafc;border:1px solid #e4e9ef;border-radius:8px"><tbody>${summaryRows(request)}</tbody></table>`;
const companyLogoPath = (request: RequestRecord) =>
  /greenmetal|gemcor/i.test(String(request.company || ''))
    ? '/brands/gemcor.png'
    : '/brands/greenlight-power.png';
const digitalReceipt = (request: RequestRecord) =>
  `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;margin:22px 0;border-collapse:separate;border-spacing:0;border:1px solid #cbd5df;border-radius:10px;overflow:hidden"><tbody><tr><td style="padding:14px 16px;background:#f7f9fb;border-bottom:1px solid #dce3ea"><div style="margin-top:10px;font-size:17px;font-weight:800;color:#153b59">REQUEST FOR PAYMENT (RFP)</div><div style="font-size:12px;color:#667085">Digital RFP – System Generated · ${escape(request.rfp_number)}</div></td></tr><tr><td style="padding:14px 16px 18px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;background:#f8fafc;border:1px solid #e4e9ef"><tbody>${summaryRows(request)}${row('Type', request.rfp_type || '—')}${row('SOF #', request.project_class || '—')}${row('Purpose', request.purpose_description || '—')}</tbody></table></td></tr></tbody></table>`;

function shell(
  title: string,
  body: string,
  preheader = title,
  request?: RequestRecord,
  siteUrl = '',
) {
  const logo = companyLogoPath(request || {});
  const company = String(request?.company || 'Greenlight Power Inc.');
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head><body style="width:100%;margin:0;background:#eef2f6;font-family:Arial,sans-serif;color:#172033"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${escape(preheader)}</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;background:#eef2f6"><tbody><tr><td align="center" style="padding:32px 12px"><table role="presentation" width="620" cellspacing="0" cellpadding="0" style="width:100%;max-width:620px;table-layout:fixed;background:#fff;border:1px solid #d8e0e8;border-radius:14px;overflow:hidden;box-shadow:0 8px 30px rgba(16,42,67,.08)"><tbody><tr><td style="height:5px;background:#2f855a;font-size:0">&nbsp;</td></tr><tr><td style="padding:22px 28px;background:#102a43;color:#fff"><img src="${escape(`${siteUrl}${logo}`)}" alt="${escape(company)}" width="190" style="display:block;width:190px;max-width:100%;height:auto;max-height:58px;object-fit:contain"><div style="margin-top:8px;color:#c9d5e2;font-size:12px">${escape(company)}</div></td></tr><tr><td style="padding:30px 28px"><h1 style="font-size:23px;line-height:1.3;margin:0 0 18px;color:#102a43">${escape(title)}</h1>${body}</td></tr><tr><td style="padding:18px 28px;background:#f7f9fb;border-top:1px solid #e4e9ef;color:#667085;font-size:12px;line-height:1.55">This is an automated workflow notification. Please keep the RFP number in the subject when following up.<br><span style="color:#8793a3">${escape(company)} &bull; Asia/Manila</span></td></tr></tbody></table></td></tr></tbody></table></body></html>`;
}

export function renderEmail(
  template: string,
  request: RequestRecord,
  payload: Record<string, unknown>,
  siteUrl: string,
  attachmentLinks: EmailAttachmentLink[],
) {
  const rfp = escape(request.rfp_number);
  const brandedShell = (title: string, body: string, preheader = title) =>
    shell(title, body, preheader, request, siteUrl);
  const remarks = payload.remarks
    ? `<div style="margin:20px 0;padding:14px 16px;border-left:4px solid #d39b22;background:#fff8e5"><strong>Remarks</strong><div style="margin-top:5px">${escape(payload.remarks)}</div></div>`
    : '';
  if (template === 'submission_received') {
    const trackingUrl =
      typeof payload.trackingToken === 'string'
        ? `${siteUrl}/track/${encodeURIComponent(payload.trackingToken)}`
        : '';
    return {
      subject: `${request.rfp_number} was submitted`,
      html: brandedShell(
        `${rfp} received`,
        `<p>Your payment request was received. Save this email to check its progress through payment.</p>${summary(request)}${trackingUrl ? `<p style="margin-top:24px">${button('View live request status', trackingUrl, '#315c93')}</p>` : ''}<p style="font-size:12px;color:#667085;line-height:1.5">The private page refreshes every 15 seconds and records each payment update in Manila time. Keep this link private. We will email you separately when your Department Head approves your request and when Finance updates its payment status.</p>`,
        `Request ${request.rfp_number} was received`,
      ),
    };
  }
  if (template === 'supervisor_review') {
    const previewOnly = payload.previewOnly === true;
    const reviewToken = typeof payload.reviewToken === 'string' ? payload.reviewToken.trim() : '';
    // Each email action opens the review page with that choice selected.
    // Never execute an approval over GET: the approver confirms via POST.
    const reviewPath =
      !previewOnly && reviewToken ? `/review/${encodeURIComponent(reviewToken)}` : '';
    const reviewUrl = reviewPath ? `${siteUrl.replace(/\/$/, '')}${reviewPath}` : '';
    const actionUrl = (action: 'approve' | 'return') => `${reviewUrl}?action=${action}`;
    const documents = attachmentLinks.length
      ? `<h2 style="font-size:16px;margin-top:24px;color:#102a43">Supporting documents</h2>${attachmentLinks.map((attachment) => `<div style="margin:14px 0 24px">${attachment.cid ? `<img src="cid:${attachment.cid}" alt="${escape(attachment.name)}" style="width:100%;max-width:540px;max-height:720px;object-fit:contain;display:block;margin:8px auto;border:1px solid #dfe4ea;border-radius:8px">` : ''}<div style="margin-top:8px;font-size:13px;text-align:center">${attachment.url ? `<a href="${escape(attachment.url)}" style="color:#315c93">${escape(attachment.name)}</a>` : escape(attachment.name)}</div></div>`).join('')}`
      : '';
    const details = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse"><tbody>${row('RFP number', request.rfp_number)}${row('Requestor', request.requestor_name)}${row('Email', request.requestor_email)}${row('Company', request.company || 'Not recorded')}${row('Department', request.department)}${row('SOF #', request.project_class)}${row('Type', request.rfp_type)}${row('Supplier / Payee', request.supplier_payee)}${row('Amount', money(request.amount))}${row('Required payment date', request.required_payment_date)}${row('Purpose', request.purpose_description)}</tbody></table>`;
    const correction = payload.correctionNote
      ? `<div style="margin-top:20px;padding:14px 16px;border-left:4px solid #315c93;background:#f1f6fc"><strong>Requestor correction note</strong><div style="margin-top:5px">${escape(payload.correctionNote)}</div></div>`
      : '';
    return {
      subject: `Review required: ${request.rfp_number}`,
      html: brandedShell(
        `Department approval — ${rfp}`,
        `<p style="margin-top:0;color:#526174">A payment request is ready for your review.</p>${details}${correction}${documents}<p style="margin-top:24px;font-size:14px;font-weight:700;color:#102a43">Choose your next action:</p>${reviewUrl ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;margin:10px 0 16px;table-layout:fixed;border-collapse:collapse"><tbody><tr><td width="22%" style="width:50%;padding:4px 4px 4px 0">${actionButton('Approve and send to Finance', actionUrl('approve'), '#1f6f4a')}</td><td width="50%" style="width:50%;padding:4px 0 4px 4px">${actionButton('Return to Requestor', actionUrl('return'), '#315c93')}</td></tr></tbody></table><p style="font-size:12px;line-height:1.5">If the buttons are not clickable, copy this secure review URL into your browser:<br><a style="overflow-wrap:anywhere;color:#315c93" href="${escape(reviewUrl)}">${escape(reviewUrl)}</a></p>` : previewOnly ? '<div style="padding:14px;border:1px solid #f0ce81;background:#fff8e7;border-radius:8px;color:#664d03;font-size:13px"><strong>DEMO PREVIEW ONLY — not an actual Department Head invitation.</strong><p style="margin-bottom:8px">The buttons below are examples and deliberately have no active links. To approve a real RFP, open the notification generated for that pending request. Super Admins can regenerate expired links in Email Delivery Diagnostics.</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;border-collapse:collapse"><tbody><tr><td width="50%" style="padding:4px 4px 4px 0"><span style="display:block;background:#1f6f4a;color:white;padding:10px 6px;border-radius:6px;text-align:center;white-space:nowrap">Approve and send to Finance</span></td><td width="50%" style="padding:4px 0 4px 4px"><span style="display:block;background:#315c93;color:white;padding:10px 6px;border-radius:6px;text-align:center;white-space:nowrap">Return to Requestor</span></td></tr></tbody></table></div>' : '<p style="color:#b42318">No active review link was included. Ask the system administrator to regenerate the Department Head approval invitation.</p>'}<p style="font-size:12px;color:#667085;line-height:1.5">For your security, these buttons only open the review page. Check the request and confirm your choice there. A returned request goes back to the requestor for correction. If your link is expired or already used, sign in to your Department Head workspace or contact the administrator for a new invitation.</p>`,
        `Review required for ${request.rfp_number}`,
      ),
    };
  }
  if (template === 'department_approved') {
    const link =
      typeof payload.trackingToken === 'string' && payload.trackingToken
        ? button(
            'Open RFP to print',
            `${siteUrl.replace(/\/$/u, '')}/track/${encodeURIComponent(payload.trackingToken)}`,
          )
        : '';
    return {
      subject: `${request.rfp_number} approved by Department Head — print your RFP`,
      html: brandedShell(
        `${rfp} approved by Department Head`,
        `<p>Your Department Head approved your request.</p><p><strong>Print your RFP and submit the hard copy to Finance</strong> with the required supporting documents.</p><p>${link ? 'Open the request below and select <strong>Print / Save PDF</strong>.' : 'Open the private tracking link in your submission email and select Print / Save PDF. If you need a copy, contact Finance.'}</p>${link}${digitalReceipt(request)}${remarks}`,
      ),
    };
  }
  if (template === 'department_rejected')
    return {
      subject: `${request.rfp_number} requires your attention`,
      html: brandedShell(
        `${rfp} not approved`,
        `<p>Your request is not approved. Please provide the requested documentation or clarify the reason.</p>${summary(request)}${remarks}`,
      ),
    };
  if (template === 'department_returned') {
    const resubmissionToken =
      typeof payload.resubmissionToken === 'string' ? payload.resubmissionToken : '';
    const resubmissionUrl = resubmissionToken
      ? `${siteUrl.replace(/\/$/, '')}/resubmit?access=${encodeURIComponent(resubmissionToken)}`
      : '';
    return {
      subject: `${request.rfp_number} returned for correction`,
      html: brandedShell(
        `${rfp} returned for correction`,
        `<p>Your request was returned for correction. Use the separate resubmission page below, enter your original reference number, review the pre-filled details, make the required changes, and submit it again. When you resubmit it using the same RFP number, CA number, or RF number, it will return to Department Head approval and the original reference will be retained.</p>${summary(request)}${remarks}${resubmissionUrl ? `<p style="margin-top:24px">${button('Open request resubmission page', resubmissionUrl, '#315c93')}</p><p style="font-size:12px;color:#667085;line-height:1.5">This secure resubmission invitation expires in 7 days and can be used once. You must enter the exact reference number shown above.</p>` : '<p style="color:#9b1c1c">The resubmission link could not be generated. Contact the RFP administrator.</p>'}`,
      ),
    };
  }
  if (template === 'finance_review_required')
    return {
      subject: `Finance member review required: ${request.rfp_number}`,
      html: brandedShell(
        `Finance member review — ${rfp}`,
        `<p>Department approval is complete. Finance members have been notified to review this request.</p>${digitalReceipt(request)}<p style="margin-top:24px">${button('Open Finance approvals', `${siteUrl}/admin/approvals`, '#315c93')}</p>`,
      ),
    };
  if (template === 'finance_head_review_required')
    return {
      subject: `Finance Head review required: ${request.rfp_number}`,
      html: brandedShell(
        `Finance Head approval — ${rfp}`,
        `<p>A Finance member approved this request. The Super Administrator, acting as Finance Head, must now approve or decline it.</p>${digitalReceipt(request)}${remarks}<p style="margin-top:24px">${button('Open Finance approvals', `${siteUrl}/admin/approvals`, '#315c93')}</p>`,
      ),
    };
  if (template === 'finance_head_rejected')
    return {
      subject: `${request.rfp_number} declined by Finance Head`,
      html: brandedShell(
        `${rfp} declined by Finance Head`,
        `<p>The Finance Head declined this request and returned it directly to you.</p>${digitalReceipt(request)}${remarks}`,
      ),
    };
  if (template === 'hard_copy_verification_required')
    return {
      subject: `Hard-copy verification required: ${request.rfp_number}`,
      html: brandedShell(
        `Hard-copy verification — ${rfp}`,
        `<p>The Finance Head approved this request. Finance must receive and manually verify the hard-copy documents in the website before actual processing can start.</p>${digitalReceipt(request)}${remarks}<p style="margin-top:24px">${button('Open Finance approvals', `${siteUrl}/admin/approvals`, '#315c93')}</p>`,
      ),
    };
  if (template === 'payment_progress') {
    const stage = String(payload.stage);
    const time = new Intl.DateTimeFormat('en-PH', {
      timeZone: 'Asia/Manila',
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(new Date(String(payload.at)));
    return {
      subject: `${request.rfp_number} · ${stage}`,
      html: brandedShell(
        `${rfp} · ${escape(stage)}`,
        `<p>Finance updated the payment status to <strong>${escape(stage)}</strong>.</p><p>${escape(time)} (Manila time)</p>${summary(request)}`,
      ),
    };
  }
  if (template === 'processing_started')
    return {
      subject: `${request.rfp_number} is processing`,
      html: brandedShell(
        `${rfp} is processing`,
        `<p>Finance Member approval and original-document receipt verification are complete. The 3-day Finance processing clock has started, and this request is ready for Check Approval.</p>${digitalReceipt(request)}<div style="margin:20px 0;padding:14px 16px;background:#edf8f2;border-radius:8px"><strong>3-day processing deadline:</strong> ${escape(formatManilaDate(payload.processingDueAt || payload.plannedCheckDate))}</div>${remarks}`,
      ),
    };
  if (template === 'finance_returned')
    return {
      subject: `${request.rfp_number} returned for attention`,
      html: brandedShell(
        `${rfp} returned`,
        `<p>Finance returned this request to the Department Approver for correction or clarification.</p>${summary(request)}${remarks}<p style="margin-top:24px">${button('Open department re-review', `${siteUrl}/admin/approvals`, '#315c93')}</p>`,
      ),
    };
  if (template === 'finance_returned_to_requestor') {
    const resubmissionToken =
      typeof payload.resubmissionToken === 'string' ? payload.resubmissionToken : '';
    const resubmissionUrl = resubmissionToken
      ? `${siteUrl.replace(/\/$/u, '')}/resubmit?access=${encodeURIComponent(resubmissionToken)}`
      : '';
    return {
      subject: `${request.rfp_number} returned for your correction`,
      html: brandedShell(
        `${rfp} returned for correction`,
        `<p>Finance returned this request directly to you for correction. Your previous answers are pre-filled. Review Finance's remarks and update the form and supporting files, then resubmit the same reference for Department Head approval.</p>${summary(request)}${remarks}${resubmissionUrl ? `<p style="margin-top:24px">${button('Open request resubmission page', resubmissionUrl, '#315c93')}</p><p style="font-size:12px;color:#667085;line-height:1.5">This secure resubmission invitation expires in 7 days and can be used once. You must enter the exact reference number shown above.</p>` : '<p style="color:#9b1c1c">The resubmission link could not be generated. Contact the RFP administrator.</p>'}`,
      ),
    };
  }
  if (template === 'documentation_required')
    return {
      subject: `${request.rfp_number} needs documentation`,
      html: brandedShell(
        `Documentation required for ${rfp}`,
        `<p>Finance needs additional supporting documentation before continuing.</p>${summary(request)}${remarks}`,
      ),
    };
  if (template === 'check_released')
    return {
      subject: `${request.rfp_number} check released`,
      html: brandedShell(
        `Check released for ${rfp}`,
        `<p>The check has been released. Please coordinate with the responsible finance staff for receipt.</p>${summary(request)}`,
      ),
    };
  if (template === 'liquidation_required') {
    const trackingUrl =
      typeof payload.trackingToken === 'string'
        ? `${siteUrl}/track/${encodeURIComponent(payload.trackingToken)}`
        : '';
    return {
      subject: `Expense liquidation required: ${request.rfp_number}`,
      html: brandedShell(
        `Expense liquidation due — ${rfp}`,
        `<p>Three days have elapsed since payment for your Cash Advance or Revolving Fund. Submit the itemized expense dates, descriptions and amounts through your private tracking page.</p>${summary(request)}${trackingUrl ? `<p style="margin-top:24px">${button('Submit expense liquidation', trackingUrl, '#315c93')}</p>` : '<p>Use the private monitoring link from your submission receipt to submit the expense list.</p>'}`,
      ),
    };
  }
  if (template === 'liquidation_submitted')
    return {
      subject: `Expense liquidation review required: ${request.rfp_number}`,
      html: brandedShell(
        `Expense liquidation submitted — ${rfp}`,
        `<p>The requestor has submitted ${escape(payload.expenseCount || 0)} expense line(s) for Finance verification.</p>${summary(request)}<p style="margin-top:24px">${button('Review liquidation in Finance', `${siteUrl}/admin/approvals`, '#315c93')}</p>`,
      ),
    };
  if (template === 'liquidation_approved')
    return {
      subject: `Expense liquidation completed: ${request.rfp_number}`,
      html: brandedShell(
        `Expense liquidation completed — ${rfp}`,
        `<p>Finance has reviewed and approved the submitted expense details.</p>${summary(request)}`,
      ),
    };
  if (template === 'liquidation_returned')
    return {
      subject: `Expense liquidation requires corrections: ${request.rfp_number}`,
      html: brandedShell(
        `Expense liquidation returned — ${rfp}`,
        `<p>Finance returned your liquidation for corrections. Open your private monitoring link and resubmit the expense list.</p>${summary(request)}${remarks}`,
      ),
    };
  if (template === 'payment_completed')
    return {
      subject: `${request.rfp_number} payment completed`,
      html: brandedShell(
        `Payment completed for ${rfp}`,
        `<p>${payload.checkReleased ? 'Finance confirmed the check was released.' : 'The payment process is complete.'} This request is now marked Paid.</p>${summary(request)}`,
      ),
    };
  return {
    subject: `${request.rfp_number} finance update`,
    html: brandedShell(
      `Update for ${rfp}`,
      `<p>The finance review status has changed.</p>${summary(request)}${remarks}`,
    ),
  };
}

export function renderEmailPreview(
  template: EmailTemplateKey,
  siteUrl: string,
  stage: PaymentStage = 'For Deposit',
) {
  const request = {
    rfp_number: 'RFP-0248',
    requestor_name: 'Juan Dela Cruz',
    requestor_email: 'juan@example.com',
    company: 'Greenlight Power Inc.',
    department: 'Operations',
    project_class: 'Plant Maintenance',
    rfp_type: 'Supplier Payment',
    supplier_payee: 'Sample Industrial Supplies',
    amount: 48750,
    required_payment_date: '2026-10-30',
    purpose_description: 'Replacement parts and preventive maintenance materials.',
  };
  const payload = {
    trackingToken: 'preview-only-not-valid',
    reviewToken: 'preview-only-not-valid',
    previewOnly: true,
    stage,
    at: new Date().toISOString(),
    remarks: 'Please review the attached supporting documents.',
    plannedCheckDate: '2026-10-30',
  };
  return renderEmail(
    template,
    request,
    payload,
    siteUrl,
    template === 'supervisor_review' ? [{ name: 'sample-invoice.pdf', url: '#' }] : [],
  );
}

import {
  ArrowDown,
  BookOpen,
  ChevronDown,
  ClipboardCheck,
  Paperclip,
  ReceiptText,
  UserRound,
} from 'lucide-react';
export function RequestGuide({
  open,
  toggle,
  goToForm,
  limits,
}: {
  open: boolean;
  toggle: () => void;
  goToForm: () => void;
  limits: { maxFiles: number; maxSizeMb: number };
}) {
  return (
    <section className="request-guide gr-card" aria-labelledby="guide-title">
      <h2 id="guide-title">
        <button type="button" aria-expanded={open} aria-controls="guide-body" onClick={toggle}>
          <BookOpen aria-hidden="true" />
          <span>How to fill out this form</span>
          <small>{open ? 'Hide guide' : 'Show guide'}</small>
          <ChevronDown aria-hidden="true" />
        </button>
      </h2>
      <div id="guide-body" hidden={!open}>
        <ol className="guide-steps">
          <li>
            <UserRound aria-hidden="true" />
            <div>
              <h3>Requestor</h3>
              <p>
                Enter your full name and email. Choose your company, then your department. The form
                assigns your approving head.
              </p>
            </div>
          </li>
          <li>
            <ReceiptText aria-hidden="true" />
            <div>
              <h3>Payment</h3>
              <p>
                Enter your PRF or SOF number (e.g. <b>PRF-10248</b> or <b>SOF-10248</b>). Select a
                payment type and choose Regular or Emergency. Add the payee, peso amount, date
                needed and purpose.
              </p>
            </div>
          </li>
          <li>
            <Paperclip aria-hidden="true" />
            <div>
              <h3>Files</h3>
              <p>
                Follow the document list for your payment type. Attach at least one external
                document. Choose up to {limits.maxFiles} PDFs or images, up to {limits.maxSizeMb}
                &nbsp;MB each. Check if original hard copies are required.
              </p>
            </div>
          </li>
          <li>
            <ClipboardCheck aria-hidden="true" />
            <div>
              <h3>Review</h3>
              <p>
                From Files, open the review screen. Check the payee, amount, date and attachments.
                Use <b>Edit</b> to make corrections, then <b>Confirm and submit</b> when ready.
              </p>
            </div>
          </li>
        </ol>
        <p className="guide-extra">
          <b>CA or RF liquidation?</b> List each expense before Files. For RF, add fund details and
          outstanding advances. The form calculates the replenishment.
        </p>
        <div className="guide-end">
          <span>
            Fields marked <b>*</b> are required. Select <strong>Continue</strong> to move to the
            next step.
          </span>
          <button type="button" className="gr-btn gr-primary" onClick={goToForm}>
            Go to form
            <ArrowDown aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}

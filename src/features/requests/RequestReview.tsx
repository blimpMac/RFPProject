import { useEffect, useState } from 'react';
import { Eye, Download, Printer, ExternalLink } from 'lucide-react';
import { Modal } from '../../components/ui';
import type { CaLiquidationExpense } from '../../components/CaLiquidationEditor';
import { RequestSupportingDocuments } from '../../components/RequestSupportingDocuments';
import { hardCopyRequirementFor } from '../../../shared/constants/document-requirements';
import { rfTotals, sumRfAmounts, type RfLiquidation } from '../../../shared/utils/rf-liquidation';
import { php, manilaDate } from '../../lib/format';
import { fields, sectionFields, type InputStep, type RequestFields } from './requestSteps';

export function AttachmentPreview({ file, close }: { file: File; close: () => void }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return (
    <Modal title="Attachment preview" onClose={close}>
      <p className="mb-3 break-all font-semibold">{file.name}</p>
      {url && (
        <>
          {file.type === 'application/pdf' ? (
            <div>
              <p>
                Open the PDF in a separate tab to check it before submitting. If your browser cannot
                display PDFs, save a copy to view on your device.
              </p>
              <a
                className="btn btn-primary mt-3"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={16} /> Open PDF in new tab
              </a>
            </div>
          ) : (
            <img
              src={url}
              alt={file.name}
              className="mx-auto max-h-[60vh] max-w-full object-contain"
            />
          )}
          <a href={url} download={file.name} className="btn btn-secondary mt-3">
            <Download size={16} /> Save a copy
          </a>
        </>
      )}
    </Modal>
  );
}
export function ReviewSummary({ values }: { values: RequestFields }) {
  return (
    <dl className="gr-summary">
      <div>
        <dt>{values.rfpType === 'RF Liquidation' ? 'Replenishment' : 'Requested amount'}</dt>
        <dd>{php.format(Number(values.amount))}</dd>
      </div>
      <div>
        <dt>Supplier / Payee</dt>
        <dd>{values.supplierPayee}</dd>
      </div>
      <div>
        <dt>Date needed</dt>
        <dd>{manilaDate(values.requiredPaymentDate)}</dd>
      </div>
    </dl>
  );
}
function LiquidationDetails({
  rf,
  expenses,
}: {
  rf?: RfLiquidation;
  expenses: CaLiquidationExpense[];
}) {
  const totals = rf && rfTotals(rf);
  const rows = rf?.expenses ?? expenses;
  return (
    <>
      {rf && totals && (
        <dl className="gr-pairs">
          {[
            ['Custodian name', rf.custodianName],
            ['Period covered', rf.periodCovered],
            ['Project / SOF #', rf.projectSof],
            ['Revolving fund', php.format(totals.revolvingFundAmount)],
            ['Previous replenishment pending', php.format(totals.previousReplenishment)],
            ['Unliquidated advances', php.format(totals.unliquidatedAdvances)],
            ['Cash on hand as of ' + manilaDate(rf.cashOnHandAsOf), php.format(totals.cashOnHand)],
            ['Replenishment', php.format(totals.expenses)],
          ].map(([title, val]) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{val}</dd>
            </div>
          ))}
        </dl>
      )}
      <h3>Itemized expenses ({rows.length})</h3>
      {rows.map((x, i) => (
        <div key={i} className="gr-row">
          <div>
            <strong>
              {i + 1}. {'itemDescription' in x ? x.itemDescription : x.description}
            </strong>
            <p>
              {manilaDate(x.date)}
              {'sofNumber' in x && x.sofNumber && ' · SOF # ' + x.sofNumber}
              {'invoiceOrNo' in x && ' · ' + x.name + ' · Invoice / OR ' + x.invoiceOrNo}
            </p>
            {'account' in x && <p>Purpose · {x.account}</p>}
          </div>
          <b>{php.format(Number(x.amount))}</b>
        </div>
      ))}
      <div className="gr-row gr-total">
        <b>Total expenses</b>
        <b>
          {php.format(
            totals?.expenses ?? sumRfAmounts(expenses.map((x) => ({ amount: Number(x.amount) }))),
          )}
        </b>
      </div>
      {!!rf?.unliquidatedAdvances.length && (
        <>
          <h3>Unliquidated advances ({rf.unliquidatedAdvances.length})</h3>
          {rf.unliquidatedAdvances.map((x, i) => (
            <div key={i} className="gr-row">
              <div>
                <b>{x.name}</b>
                <p>
                  {manilaDate(x.date)} · {x.purpose}
                </p>
              </div>
              <b>{php.format(x.amount)}</b>
            </div>
          ))}
        </>
      )}
    </>
  );
}
export function ReviewDetails({
  step,
  values,
  expenses,
  rf,
  files,
  preview,
}: {
  step: InputStep;
  values: RequestFields;
  expenses: CaLiquidationExpense[];
  rf?: RfLiquidation;
  files: File[];
  preview: (file: File) => void;
}) {
  if (step === 'liquidation') return <LiquidationDetails rf={rf} expenses={expenses} />;
  if (step === 'files')
    return (
      <>
        {files.length ? (
          files.map((file) => (
            <div key={file.name} className="gr-row">
              <div>
                <b>{file.name}</b>
                <p>{Math.ceil(file.size / 1024)} KB</p>
              </div>
              <button
                type="button"
                className="gr-edit"
                aria-label={'Preview ' + file.name}
                onClick={() => preview(file)}
              >
                <Eye size={18} />
                Preview
              </button>
            </div>
          ))
        ) : (
          <p>Attach at least one external document before submitting.</p>
        )}
        <details className="gr-docs">
          <summary>Document requirements</summary>
          <RequestSupportingDocuments rfpType={values.rfpType} />
        </details>
        {hardCopyRequirementFor(values.rfpType) === 'yes' && (
          <p className="gr-hint">
            <Printer size={16} />
            Original hard copies are required.
          </p>
        )}
      </>
    );
  return (
    <dl className="gr-pairs">
      {sectionFields[step].map((key) => (
        <div
          className={key === 'purposeDescription' || key === 'approvingHead' ? 'gr-wide' : ''}
          key={key}
        >
          <dt>{key === 'amount' && rf ? 'Replenishment (PHP)' : fields[key]}</dt>
          <dd>
            {key === 'amount'
              ? php.format(Number(values.amount))
              : key === 'requiredPaymentDate'
                ? manilaDate(values[key])
                : values[key]}
          </dd>
        </div>
      ))}
    </dl>
  );
}

import { useEffect, useState } from 'react';
import { get } from '../../lib/api';
import { Spinner } from '../../components/ui';
import { php, manilaDate } from '../../lib/format';
import type { RfpRequest } from '../../types';
import {
  type DigitalRfpAttachment,
  type DigitalRfpOperations,
  type DigitalRfpWorkflow,
  type DigitalRfpRequest,
} from '../../components/DigitalRfpReceipt';
import { DigitalRfpReceipt } from '../../components/DigitalRfpReceipt';
import { RfLiquidationPrint } from '../../components/RfLiquidationPrint';
import type { FinanceReceipt } from '../../../shared/contracts/digital-rfp';
import type { RfLiquidation } from '../../../shared/utils/rf-liquidation';
import { normalizeFinanceReceipt } from '../../../shared/contracts/digital-rfp';

export function SubmittedRfpForm({ requestId }: { requestId: string }) {
  const [data, setData] = useState<{
    request: RfpRequest;
    attachments: DigitalRfpAttachment[];
  }>();
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    get<{ request: RfpRequest; attachments: DigitalRfpAttachment[] }>(
      `digital-rfp/${encodeURIComponent(requestId)}`,
    )
      .then((result) => {
        if (active) setData(result);
      })
      .catch((cause: unknown) => {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Could not load submitted form.');
      });
    return () => {
      active = false;
    };
  }, [requestId]);

  if (error)
    return (
      <p className="mt-4 rounded bg-red-50 p-3 text-sm text-red-700" role="alert">
        {error}
      </p>
    );
  if (!data) return <Spinner label="Loading submitted form" />;

  const request = data.request;
  const raw = request.raw_record || {};
  const rfLiquidation = raw.rf_liquidation as RfLiquidation | undefined;
  const liquidationExpenses =
    (raw.liquidation_expenses as { date: string; description: string; amount: number }[]) || [];
  const type = request.rfp_type || '';
  const isRf = /revolving\s*fund|\bRF\b/i.test(type);
  const isCa = /cash\s*advance|\bCA\b/i.test(type);
  const isFund = isRf || isCa;
  const isRfLiquidation = isRf && /liquidation/i.test(type) && !!rfLiquidation;
  const title = isRf ? 'Digital RF Form' : isCa ? 'Digital CA Form' : 'Digital RFP Form';
  const fields: [string, string][] = [
    ['Reference number', request.rfp_number],
    ['Requestor', request.requestor_name],
    ['Requestor email', request.requestor_email],
    ['Company', request.company || '—'],
    ['Department', request.department],
    ['Request type', String(raw.request_type || request.request_type || '—')],
    ['Payee / custodian', request.supplier_payee],
    ['PRF / SOF #', request.project_class],
    ...(isCa
      ? [
          ['CA Reference #', request.ca_reference || String(raw.ca_reference || '—')] as [
            string,
            string,
          ],
        ]
      : []),
    ['Purpose', request.purpose_description],
    ['Amount', php.format(request.amount)],
    ['Required payment date', manilaDate(request.required_payment_date)],
    ['Department head', request.approving_head],
    ['Date submitted', manilaDate(request.submitted_at, true)],
  ];

  return (
    <section className="mt-5" aria-labelledby="submitted-request-form-heading">
      <h3 id="submitted-request-form-heading" className="finance-section-title">
        {title}
      </h3>
      {isRfLiquidation ? (
        <div className="finance-receipt-preview rf-form-preview">
          <RfLiquidationPrint
            form={rfLiquidation}
            company={request.company || ''}
            department={request.department}
            departmentHead={request.approving_head}
            reference={request.rfp_number}
          />
        </div>
      ) : isFund ? (
        <div className="finance-detail-grid finance-detail-grid-compact">
          {fields.map(([label, value]) => (
            <div className="finance-detail" key={label}>
              <span>{label}</span>
              <strong>{value || '—'}</strong>
            </div>
          ))}
          {isCa && liquidationExpenses.length > 0 && (
            <div className="finance-update-wide">
              <h4 className="font-semibold">Liquidation expenses</h4>
              <div className="finance-table-wrap mt-2">
                <table className="finance-request-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Description</th>
                      <th>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {liquidationExpenses.map((expense, index) => (
                      <tr key={index}>
                        <td>{expense.date || '—'}</td>
                        <td>{expense.description || '—'}</td>
                        <td>{php.format(Number(expense.amount || 0))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="finance-receipt-preview">
          <DigitalRfpReceipt
            request={request as unknown as DigitalRfpRequest}
            attachments={data.attachments}
            workflow={(raw.finance_workflow || {}) as DigitalRfpWorkflow}
            financeOperations={(raw.finance_operations || {}) as DigitalRfpOperations}
            financeReceipt={
              normalizeFinanceReceipt(raw, {
                finalStatus: request.final_status,
                plannedCheckDate: request.planned_check_date,
              }) as FinanceReceipt
            }
            submissionChecklist={(raw.submission_checklist as string[]) || []}
            liquidationExpenses={liquidationExpenses}
            rfLiquidation={rfLiquidation}
          />
        </div>
      )}
    </section>
  );
}

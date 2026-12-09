import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(path, 'utf8');
const lineCount = (path: string) => read(path).split(/\r?\n/).length;

test('staff route stays a thin dispatcher', () => {
  const staff = read('server/routes/staff.ts');
  assert.ok(lineCount('server/routes/staff.ts') <= 70, 'staff.ts should remain a thin dispatcher');
  for (const route of ['finance/action', 'finance/update', 'department/action', 'audit-trail']) {
    assert.equal(staff.includes(route), false, `${route} must stay in a focused route module`);
  }
});

test('approval workspace composes dedicated feature modules', () => {
  // The page still owns the workflow orchestration, but its major UI and
  // domain concerns must remain in dedicated feature modules.
  assert.ok(lineCount('src/pages/ApprovalsPage.tsx') <= 850);
  for (const path of [
    'src/features/approvals/workflow.ts',
    'src/features/approvals/ApprovalQueueFilters.tsx',
    'src/features/approvals/ApprovalQueueTable.tsx',
    'src/features/approvals/FinanceUpdateForm.tsx',
    'src/features/approvals/WorkflowActionPanel.tsx',
    'src/features/approvals/RequestSla.tsx',
    'server/routes/staff/finance.ts',
    'server/routes/staff/monitoring.ts',
    'server/routes/staff/attachments.ts',
  ]) {
    assert.ok(read(path).length > 0, `${path} must exist and contain its feature implementation`);
  }
  const page = read('src/pages/ApprovalsPage.tsx');
  assert.ok(page.includes('ApprovalQueueFilters'));
  assert.ok(page.includes('ApprovalQueueTable'));
  assert.ok(page.includes('FinanceUpdateForm'));
  assert.ok(page.includes('WorkflowActionPanel'));
});

test('return destinations stay distinct and requestors can manage resubmission files', () => {
  const actionOptions = read('src/features/approvals/workflow.ts');
  const approvalsPage = read('src/pages/ApprovalsPage.tsx');
  const financeFlow = read('server/services/fina...[truncated]
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chatRoleLabel,
  classifyChatAttachment,
  directConversationKey,
  isStaffChatEligible,
  safeChatFileName,
} from './staff-chat.js';

test('staff chat allows only the requested finance, department head and IT roles', () => {
  assert.equal(isStaffChatEligible(['super_administrator']), true);
  assert.equal(isStaffChatEligible(['finance_head']), true);
  assert.equal(isStaffChatEligible(['finance_reviewer']), true);
  assert.equal(isStaffChatEligible(['department_approver']), true);
  assert.equal(isStaffChatEligible([], true), true);
  assert.equal(isStaffChatEligible(['administrator']), false);
  assert.equal(isStaffChatEligible([]), false);
});

test('staff chat labels the four eligible groups clearly', () => {
  assert.equal(chatRoleLabel(['super_administrator']), 'Finance Head');
  assert.equal(chatRoleLabel(['finance_head']), 'Finance Head');
  assert.equal(chatRoleLabel(['finance_reviewer']), 'Finance Member');
  assert.equal(chatRoleLabel(['department_approver']), 'Department Head');
  assert.equal(chatRoleLabel([], true), 'IT Administrator');
});

test('direct conversation keys are stable regardless of participant order', () => {
  assert.equal(directConversationKey(['b', 'a']), 'a:b');
  assert.equal(directConversationKey(['a', 'b', 'a']), 'a:b');
});

test('chat filenames cannot escape their own storage path', () => {
  assert.equal(safeChatFileName('../../secret.sql'), '_.._secret.sql');
  assert.equal(safeChatFileName('team notes.txt'), 'team notes.txt');
  assert.equal(safeChatFileName(''), 'attachment');
});

test('chat accepts supported images, documents and source-code files only', () => {
  assert.equal(classifyChatAttachment('photo.png', 'image/png', 100), 'image');
  assert.equal(classifyChatAttachment('report.pdf', 'application/pdf', 100), 'file');
  assert.equal(
    classifyChatAttachment(
      'budget.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      100,
    ),
    'file',
  );
  assert.equal(classifyChatAttachment('approval.ts', 'text/plain', 100), 'code');
  assert.equal(classifyChatAttachment('query.sql', 'application/sql', 100), 'code');
  assert.equal(classifyChatAttachment('virus.exe', 'application/octet-stream', 100), null);
  assert.equal(classifyChatAttachment('photo.png', 'text/plain', 100), null);
  assert.equal(classifyChatAttachment('large.pdf', 'application/pdf', 21 * 1024 * 1024), null);
});

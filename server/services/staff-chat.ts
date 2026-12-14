export const STAFF_CHAT_ROLES = [
  'super_administrator',
  'finance_head',
  'finance_reviewer',
  'department_approver',
] as const;

export {
  classifyChatAttachment,
  safeChatFileName,
  STAFF_CHAT_BUCKET,
  STAFF_CHAT_MAX_FILE_BYTES,
  STAFF_CHAT_MAX_FILES_PER_MESSAGE,
  STAFF_CHAT_MAX_TOTAL_BYTES,
  type ChatAttachmentKind,
} from '../../shared/chat-attachment-policy.js';

export function directConversationKey(userIds: string[]): string {
  return [...new Set(userIds)].sort((left, right) => left.localeCompare(right)).join(':');
}

export function chatRoleLabel(roles: string[], isIT = false): string {
  if (isIT) return 'IT Administrator';
  if (roles.includes('super_administrator') || roles.includes('finance_head')) {
    return 'Finance Head';
  }
  if (roles.includes('finance_reviewer')) return 'Finance Member';
  if (roles.includes('department_approver')) return 'Department Head';
  return 'Staff';
}

export function isStaffChatEligible(roles: string[], isIT = false): boolean {
  return isIT || roles.some((role) => (STAFF_CHAT_ROLES as readonly string[]).includes(role));
}

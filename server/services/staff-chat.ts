export const STAFF_CHAT_ROLES = [
  'super_administrator',
  'finance_head',
  'finance_reviewer',
  'department_approver',
] as const;

export const STAFF_CHAT_BUCKET = 'staff-chat-files';
export const STAFF_CHAT_MAX_FILE_BYTES = 20 * 1024 * 1024;
export const STAFF_CHAT_MAX_FILES_PER_MESSAGE = 10;
export const STAFF_CHAT_MAX_TOTAL_BYTES = 50 * 1024 * 1024;

const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const codeExtensions = new Set([
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.json',
  '.py',
  '.sql',
  '.html',
  '.css',
  '.sh',
  '.yaml',
  '.yml',
  '.xml',
  '.java',
  '.c',
  '.cpp',
  '.h',
  '.go',
  '.rs',
  '.php',
  '.rb',
  '.swift',
  '.kt',
  '.dart',
]);
const documentExtensions = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.txt',
  '.md',
  '.csv',
  '.zip',
]);

const codeMimeTypes = new Set([
  'application/json',
  'application/javascript',
  'text/javascript',
  'application/sql',
  'text/plain',
  'text/html',
  'text/css',
  'application/xml',
  'text/xml',
]);

const documentMimeTypes = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/zip',
  'application/octet-stream',
]);

export type ChatAttachmentKind = 'image' | 'file' | 'code';

export function directConversationKey(userIds: string[]): string {
  return [...new Set(userIds)].sort((left, right) => left.localeCompare(right)).join(':');
}

export function safeChatFileName(fileName: string): string {
  const normalized = [...fileName.normalize('NFKC')]
    .map((character) => {
      const code = character.charCodeAt(0);
      return character === '/' || character === '\\' || code <= 31 || code === 127
        ? '_'
        : character;
    })
    .join('')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^\.+/u, '');
  return (normalized || 'attachment').slice(0, 180);
}

export function classifyChatAttachment(
  fileName: string,
  mimeType: string,
  sizeBytes: number,
): ChatAttachmentKind | null {
  if (!Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > STAFF_CHAT_MAX_FILE_BYTES) {
    return null;
  }

  const extension = fileName.toLowerCase().match(/\.[a-z0-9]{1,12}$/u)?.[0] || '';
  const mime = mimeType.toLowerCase().split(';', 1)[0].trim();

  if (imageExtensions.has(extension)) {
    return ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime) ? 'image' : null;
  }

  if (codeExtensions.has(extension)) {
    return codeMimeTypes.has(mime) ? 'code' : null;
  }

  if (documentExtensions.has(extension)) {
    return documentMimeTypes.has(mime) ? 'file' : null;
  }

  return null;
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

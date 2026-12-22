/** Bring the selected conversation to the right without duplicating an open window. */
export function openChatWindow<T extends { id: string }>(current: T[], next: T): T[] {
  return [...current.filter((chat) => chat.id !== next.id), next].slice(-2);
}

export type ChatView = 'inbox' | 'new' | 'conversation' | 'both';

/** Keep drafts mounted, but never show a conversation beside the inbox. */
export function visibleChatWindows<T>(chats: T[], view: ChatView, panelCount: number): T[] {
  if (view === 'inbox' || view === 'new') return [];
  return chats.slice(view === 'both' && panelCount >= 2 ? -2 : -1);
}

// Show local sends immediately, in input order, even if the device clock is behind.
export function withPendingMessages<T extends { id: string }>(confirmed: T[], pending: T[]): T[] {
  const ids = new Set(confirmed.map((message) => message.id));
  return [...confirmed, ...pending.filter((message) => !ids.has(message.id))];
}

/** Merge server history and realtime refreshes without duplicating or reordering messages. */
export function mergeChatHistory<
  T extends { id: string; createdAt: string; unsentAt?: string | null },
>(current: T[], incoming: T[]): T[] {
  const merged = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) {
    const previous = merged.get(message.id);
    if (previous?.unsentAt && !message.unsentAt) continue;
    merged.set(message.id, message);
  }
  return [...merged.values()].sort(
    (left, right) =>
      Date.parse(left.createdAt) - Date.parse(right.createdAt) || left.id.localeCompare(right.id),
  );
}

export type ChatInsert = {
  id: string;
  conversationId: string;
  senderId: string | null;
  body: string;
  messageType: 'text' | 'code';
  codeLanguage: string | null;
  createdAt: string;
  unsentAt?: string | null;
};

/** Convert a database change payload to the immediate, attachment-free message shape. */
export function parseChatInsert(value: unknown): ChatInsert | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    typeof row.conversation_id !== 'string' ||
    (row.sender_id !== null && typeof row.sender_id !== 'string') ||
    typeof row.body !== 'string' ||
    (row.message_type !== 'text' && row.message_type !== 'code') ||
    (row.code_language !== null && typeof row.code_language !== 'string') ||
    typeof row.created_at !== 'string' ||
    !Number.isFinite(Date.parse(row.created_at))
  ) {
    return null;
  }
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: typeof row.sender_id === 'string' ? row.sender_id : null,
    body: row.body,
    messageType: row.message_type,
    codeLanguage: typeof row.code_language === 'string' ? row.code_language : null,
    createdAt: row.created_at,
    ...(typeof row.unsent_at === 'string' ? { unsentAt: row.unsent_at } : {}),
  };
}

export type ChatAttachmentPreviewKind = 'image' | 'pdf' | 'text' | 'details';

export function chatAttachmentPreviewKind(file: {
  fileName: string;
  mimeType: string;
  kind: string;
  sizeBytes: number;
}): ChatAttachmentPreviewKind {
  const name = file.fileName.toLowerCase();
  const mime = file.mimeType.toLowerCase().split(';', 1)[0].trim();
  if (
    file.kind === 'image' &&
    ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)
  ) {
    return 'image';
  }
  if (name.endsWith('.pdf') && mime === 'application/pdf') return 'pdf';
  // Source files (including HTML and XML) are shown as escaped text, never executed.
  const textFile = file.kind === 'code' || /\.(txt|md|csv)$/u.test(name);
  if (textFile && file.sizeBytes <= 1024 * 1024) return 'text';
  return 'details';
}

export function redactChatMessage<
  T extends {
    body: string;
    messageType: 'text' | 'code';
    codeLanguage: string | null;
    attachments: unknown[];
    unsentAt?: string | null;
  },
>(message: T, unsentAt: string): T & { unsentAt: string } {
  return {
    ...message,
    body: '',
    messageType: 'text',
    codeLanguage: null,
    attachments: [],
    unsentAt: message.unsentAt || unsentAt,
  };
}

export function pushChatNotification<T extends { id: string }>(current: T[], next: T): T[] {
  if (current.some((item) => item.id === next.id)) return current;
  return [next, ...current].slice(0, 3);
}

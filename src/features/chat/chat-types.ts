export type ChatPerson = {
  id: string;
  fullName: string;
  department: string | null;
  roles: string[];
  roleLabel: string;
};

export type ChatConversation = {
  id: string;
  kind: 'direct' | 'group';
  title: string;
  lastMessage: string;
  lastMessageAt: string;
  lastMessageId: string | null;
  lastMessageUnsent: boolean;
  lastMessageSenderId: string | null;
  unreadCount: number;
  readReceipts?: Record<string, string>;
  participants: ChatPerson[];
};

export type ChatAttachment = {
  id: string;
  messageId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'file' | 'code';
  url: string | null;
};

export type ChatMessage = {
  id: string;
  conversationId: string;
  senderId: string | null;
  senderName: string;
  body: string;
  messageType: 'text' | 'code';
  codeLanguage: string | null;
  createdAt: string;
  unsentAt?: string | null;
  attachments: ChatAttachment[];
};

export type ChatPeopleResponse = { people: ChatPerson[] };
export type ChatConversationsResponse = { conversations: ChatConversation[] };
export type ChatMessagesResponse = {
  messages: ChatMessage[];
  olderUnsent?: Array<{ id: string; unsentAt: string }>;
};
export type ChatNotification = { id: string; conversationId: string; senderId: string };
export type ChatOnlineResponse = { onlineUserIds: string[]; onlineCount: number };

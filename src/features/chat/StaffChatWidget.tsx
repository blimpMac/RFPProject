import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Code2,
  Eye,
  FileText,
  LoaderCircle,
  ListChecks,
  MessageCircle,
  Paperclip,
  Plus,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { ChatAttachmentPreview } from './ChatAttachmentPreview';
import { useAuth } from '../../components/AuthProvider';
import { get, post } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import {
  mergeChatHistory,
  openChatWindow,
  parseChatInsert,
  pushChatNotification,
  redactChatMessage,
  type ChatInsert,
} from '../../../shared/chat-behavior';
import './staff-chat-motion.css';

const CHAT_BUCKET = 'staff-chat-files';
const MAX_FILES = 10;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const allowedExtensions = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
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

type ChatPerson = {
  id: string;
  fullName: string;
  department: string | null;
  roles: string[];
  roleLabel: string;
};

type ChatConversation = {
  id: string;
  kind: 'direct' | 'group';
  title: string;
  lastMessage: string;
  lastMessageAt: string;
  lastMessageSenderId: string | null;
  unreadCount: number;
  readReceipts?: Record<string, string>;
  participants: ChatPerson[];
};

type ChatAttachment = {
  id: string;
  messageId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'file' | 'code';
  url: string;
};

type ChatMessage = {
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

type ChatPeopleResponse = { people: ChatPerson[] };
type ChatConversationsResponse = { conversations: ChatConversation[] };
type ChatMessagesResponse = {
  messages: ChatMessage[];
  olderUnsent?: Array<{ id: string; unsentAt: string }>;
};
type ChatNotification = { id: string; conversationId: string; senderId: string };
type ChatOnlineResponse = { onlineUserIds: string[]; onlineCount: number };

function safeFileName(name: string) {
  const normalized = [...name.normalize('NFKC')]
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
  return normalized.slice(0, 180) || 'attachment';
}
function fileExtension(name: string) {
  return name.toLowerCase().match(/\.[a-z0-9]{1,12}$/u)?.[0] || '';
}

function chatMimeType(file: File) {
  const extension = fileExtension(file.name);
  if (imageExtensions.has(extension)) {
    if (file.type) return file.type;
    return extension === '.jpg' || extension === '.jpeg'
      ? 'image/jpeg'
      : extension === '.png'
        ? 'image/png'
        : extension === '.gif'
          ? 'image/gif'
          : 'image/webp';
  }
  if (extension === '.json') return 'application/json';
  if (extension === '.sql') return 'application/sql';
  if (['.js', '.jsx', '.ts', '.tsx'].includes(extension)) return 'text/javascript';
  if (extension === '.html') return 'text/html';
  if (extension === '.css') return 'text/css';
  if (extension === '.xml') return 'application/xml';
  if (extension === '.pdf') return 'application/pdf';
  if (extension === '.doc') return 'application/msword';
  if (extension === '.docx')
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (extension === '.xls') return 'application/vnd.ms-excel';
  if (extension === '.xlsx')
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (extension === '.ppt') return 'application/vnd.ms-powerpoint';
  if (extension === '.pptx')
    return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  if (extension === '.zip') return 'application/zip';
  if (codeExtensions.has(extension) || ['.txt', '.md', '.csv'].includes(extension)) {
    return 'text/plain';
  }
  return file.type || 'application/octet-stream';
}

function formatTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-PH', { hour: 'numeric', minute: '2-digit' }).format(date);
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function avatarText(name: string) {
  return (
    name
      .split(/\s+/u)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || 'S'
  );
}

export function StaffChatWidget() {
  const { session, roles, identity } = useAuth();
  const eligible = roles.some((role) =>
    [
      'super_administrator',
      'finance_head',
      'finance_reviewer',
      'department_approver',
      'it_administrator',
    ].includes(role),
  );
  if (!session || !eligible) return null;

  return (
    <StaffChatDock
      key={session.user.id}
      currentUserId={session.user.id}
      fullName={identity?.fullName || 'Staff'}
    />
  );
}

function StaffChatDock({ currentUserId, fullName }: { currentUserId: string; fullName: string }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [directoryOpen, setDirectoryOpen] = useState(true);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [onlineCount, setOnlineCount] = useState(0);
  const [openChats, setOpenChats] = useState<ChatConversation[]>([]);
  const [notifications, setNotifications] = useState<ChatNotification[]>([]);
  const notifiedIds = useRef(new Set<string>());
  const [search, setSearch] = useState('');
  const [showNewChat, setShowNewChat] = useState(false);
  const [peopleSearch, setPeopleSearch] = useState('');
  const [selectedPeople, setSelectedPeople] = useState<string[]>([]);
  const [groupTitle, setGroupTitle] = useState('');
  const [loading, setLoading] = useState(false);
  const [startingChat, setStartingChat] = useState(false);
  const [error, setError] = useState('');
  const [refreshVersions, setRefreshVersions] = useState<Record<string, number>>({});
  const [syncVersion, setSyncVersion] = useState(0);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const conversationRequest = useRef(0);
  const liveListeners = useRef(new Map<string, (row: ChatInsert) => void>());
  const dismissNotification = useCallback((id: string) => {
    setNotifications((current) => current.filter((item) => item.id !== id));
  }, []);
  const unreadTotal = conversations.reduce((sum, chat) => sum + chat.unreadCount, 0);

  const loadConversations = useCallback(async () => {
    const request = ++conversationRequest.current;
    const result = await get<ChatConversationsResponse>('chat/conversations');
    if (request === conversationRequest.current) setConversations(result.conversations || []);
  }, []);
  const loadPeople = useCallback(async () => {
    const result = await get<ChatPeopleResponse>('chat/people');
    setPeople(result.people || []);
  }, []);

  const loadOnline = useCallback(async () => {
    const result = await get<ChatOnlineResponse>('chat/online');
    setOnlineUserIds(result.onlineUserIds || []);
    setOnlineCount(result.onlineCount || 0);
  }, []);

  const subscribeToMessages = useCallback((id: string, receive: (row: ChatInsert) => void) => {
    liveListeners.current.set(id, receive);
    return () => {
      if (liveListeners.current.get(id) === receive) liveListeners.current.delete(id);
    };
  }, []);

  const refreshConversation = useCallback(
    (id: string) => {
      setRefreshVersions((current) => ({ ...current, [id]: (current[id] || 0) + 1 }));
      void loadConversations().catch(() => {});
    },
    [loadConversations],
  );

  const markRead = useCallback(
    async (conversationId: string, messageId: string) => {
      await post('chat/conversations/' + conversationId + '/read', { throughMessageId: messageId });
      void loadConversations().catch(() => {});
    },
    [loadConversations],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    void Promise.all([loadConversations(), loadPeople(), loadOnline()])
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Chat could not load.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadConversations, loadOnline, loadPeople]);

  useEffect(() => {
    let active = true;
    const channel = supabase
      .channel('staff-chat-inbox:' + currentUserId)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages' },
        (payload) => {
          const row = parseChatInsert(payload.new);
          if (!row) return;
          // The payload is from membership-filtered Postgres Changes, not client Broadcast.
          liveListeners.current.get(row.conversationId)?.(row);
          refreshConversation(row.conversationId);
          if (row.senderId && row.senderId !== currentUserId && !row.unsentAt) {
            const seen = notifiedIds.current;
            if (!seen.has(row.id)) {
              seen.add(row.id);
              if (seen.size > 500) {
                const oldest = seen.values().next().value;
                if (oldest) seen.delete(oldest);
              }
              const notification = {
                id: row.id,
                conversationId: row.conversationId,
                senderId: row.senderId,
              };
              setNotifications((current) => pushChatNotification(current, notification));
              void loadPeople().catch(() => {});
            }
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'chat_messages' },
        (payload) => {
          const row = parseChatInsert(payload.new);
          if (!row?.unsentAt) return;
          liveListeners.current.get(row.conversationId)?.(row);
          dismissNotification(row.id);
          refreshConversation(row.conversationId);
        },
      );
    void supabase.realtime
      .setAuth()
      .then(() => {
        if (!active) return;
        channel.subscribe((status) => {
          if (!active) return;
          setRealtimeConnected(status === 'SUBSCRIBED');
          if (status === 'SUBSCRIBED') {
            void loadConversations().catch(() => {});
            setSyncVersion((value) => value + 1);
          }
        });
      })
      .catch(() => {
        if (active) setRealtimeConnected(false);
      });
    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, dismissNotification, loadConversations, loadPeople, refreshConversation]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void Promise.all([loadConversations(), loadOnline()]).catch(() => {});
      setSyncVersion((value) => value + 1);
    };
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, realtimeConnected ? 30000 : 3000);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(timer);
    };
  }, [loadConversations, loadOnline, realtimeConnected]);

  const filteredConversations = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return conversations;
    return conversations.filter((conversation) =>
      (conversation.title + ' ' + conversation.lastMessage).toLowerCase().includes(term),
    );
  }, [conversations, search]);
  const filteredPeople = useMemo(() => {
    const term = peopleSearch.trim().toLowerCase();
    return people
      .filter(
        (person) =>
          person.id !== currentUserId &&
          (!term ||
            (person.fullName + ' ' + person.department + ' ' + person.roleLabel)
              .toLowerCase()
              .includes(term)),
      )
      .sort(
        (left, right) =>
          Number(onlineUserIds.includes(right.id)) - Number(onlineUserIds.includes(left.id)) ||
          left.fullName.localeCompare(right.fullName),
      );
  }, [currentUserId, onlineUserIds, people, peopleSearch]);

  const selectConversation = (conversation: ChatConversation) => {
    setOpenChats((current) => openChatWindow(current, conversation));
    setDirectoryOpen(false);
    setShowNewChat(false);
    setOpen(true);
    setPinned(true);
    setError('');
  };

  const openNotification = async (notification: ChatNotification) => {
    dismissNotification(notification.id);
    try {
      const existing = conversations.find((chat) => chat.id === notification.conversationId);
      if (existing) {
        selectConversation(existing);
        return;
      }
      const result = await get<ChatConversationsResponse>('chat/conversations');
      const chat = result.conversations.find((item) => item.id === notification.conversationId);
      if (chat) selectConversation(chat);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Conversation could not open.');
      setOpen(true);
      setPinned(true);
      setDirectoryOpen(true);
    }
  };

  const closeConversation = (id: string) => {
    setOpenChats((current) => current.filter((chat) => chat.id !== id));
    if (openChats.length === 1) setDirectoryOpen(true);
  };

  const startConversation = async (participantIds = selectedPeople) => {
    if (!participantIds.length || startingChat) return;
    setStartingChat(true);
    setError('');
    try {
      const result = await post<{ conversation: ChatConversation }>('chat/conversations', {
        participantIds,
        title: participantIds.length > 1 ? groupTitle.trim() || undefined : undefined,
      });
      selectConversation(result.conversation);
      void loadConversations().catch(() => {});
      setShowNewChat(false);
      setSelectedPeople([]);
      setPeopleSearch('');
      setGroupTitle('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The conversation could not be created.');
    } finally {
      setStartingChat(false);
    }
  };

  const showDirectory = directoryOpen || !openChats.length;
  const panelWidth = Math.min(400, Math.max(0, viewportWidth - 32));
  const panelCount = Math.max(1, Math.floor((viewportWidth - 20) / (panelWidth + 12)));
  const visibleChats = openChats.slice(-Math.max(1, panelCount - Number(showDirectory)));
  const displayedChats = showDirectory && panelCount === 1 ? [] : visibleChats;

  return (
    <>
      <div
        className="fixed bottom-4 right-4 z-[90] flex flex-col items-end gap-3"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => {
          if (!pinned) setOpen(false);
        }}
      >
        <div className={(open ? 'flex' : 'hidden') + ' max-w-[calc(100vw-2rem)] items-end gap-3'}>
          {showDirectory && (
            <section
              className="staff-chat-panel flex shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
              aria-label="Staff Messenger"
            >
              {showNewChat ? (
                <>
                  <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                    <button
                      type="button"
                      className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      onClick={() => setShowNewChat(false)}
                      aria-label="Back to conversations"
                    >
                      ‹
                    </button>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-semibold text-slate-900 dark:text-white">New message</h3>
                      <p className="text-xs text-slate-500">
                        Choose Finance, Department Head or IT staff.
                      </p>
                    </div>
                  </div>
                  <div className="space-y-3 border-b border-slate-200 p-3 dark:border-slate-800">
                    <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 dark:border-slate-700">
                      <Search size={16} className="text-slate-400" />
                      <input
                        className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none"
                        placeholder="Find a staff member"
                        value={peopleSearch}
                        onChange={(event) => setPeopleSearch(event.target.value)}
                      />
                    </label>
                    {selectedPeople.length > 1 && (
                      <input
                        className="input"
                        placeholder="Group name (optional)"
                        value={groupTitle}
                        onChange={(event) => setGroupTitle(event.target.value)}
                      />
                    )}
                    <p className="text-xs text-slate-500">
                      {selectedPeople.length
                        ? selectedPeople.length + ' selected'
                        : 'Select one person for a private chat, or several for a group.'}
                    </p>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto p-2">
                    {filteredPeople.map((person) => (
                      <div
                        key={person.id}
                        className="flex items-center gap-2 rounded-xl px-3 py-3 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selectedPeople.includes(person.id)}
                            onChange={(event) =>
                              setSelectedPeople((current) =>
                                event.target.checked
                                  ? [...current, person.id]
                                  : current.filter((id) => id !== person.id),
                              )
                            }
                          />
                          <span className="grid h-9 w-9 place-items-center rounded-full bg-slate-200 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            {avatarText(person.fullName)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <strong className="block truncate text-sm text-slate-800 dark:text-slate-100">
                              {person.fullName}
                            </strong>
                            <small className="block truncate text-xs text-slate-500">
                              {person.roleLabel}
                              {person.department ? ' · ' + person.department : ''}
                            </small>
                          </span>
                          {onlineUserIds.includes(person.id) && (
                            <span
                              className="h-2.5 w-2.5 rounded-full bg-emerald-500"
                              title="Online"
                            />
                          )}
                        </label>
                        <button
                          type="button"
                          className="rounded-lg p-2 text-[#173f6b] hover:bg-blue-100 dark:text-blue-300 dark:hover:bg-slate-700"
                          title={'Chat with ' + person.fullName}
                          aria-label={'Chat with ' + person.fullName}
                          disabled={startingChat}
                          onClick={() => void startConversation([person.id])}
                        >
                          <MessageCircle size={18} />
                        </button>
                      </div>
                    ))}
                    {!filteredPeople.length && (
                      <p className="p-6 text-center text-sm text-slate-500">
                        No matching staff members.
                      </p>
                    )}
                  </div>
                  <div className="border-t border-slate-200 p-3 dark:border-slate-800">
                    <button
                      type="button"
                      className="btn btn-primary w-full"
                      disabled={!selectedPeople.length || startingChat}
                      onClick={() => void startConversation()}
                    >
                      {startingChat ? (
                        <LoaderCircle size={16} className="animate-spin" />
                      ) : (
                        <MessageCircle size={16} />
                      )}
                      {startingChat
                        ? 'Starting…'
                        : selectedPeople.length > 1
                          ? 'Create group chat'
                          : 'Start chat'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between border-b border-slate-200 px-4 py-4 dark:border-slate-800">
                    <div>
                      <h2 className="text-base font-bold text-slate-900 dark:text-white">
                        Staff Messages
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500">{onlineCount} online</p>
                    </div>
                    <button
                      type="button"
                      className="rounded-lg p-2 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
                      onClick={() => {
                        setShowNewChat(true);
                        setDirectoryOpen(true);
                      }}
                      aria-label="New conversation"
                      title="New conversation"
                    >
                      <Plus size={19} />
                    </button>
                  </div>
                  <div className="border-b border-slate-200 p-3 dark:border-slate-800">
                    <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-950">
                      <Search size={16} className="shrink-0 text-slate-400" />
                      <input
                        className="min-w-0 flex-1 border-0 bg-transparent py-2 text-sm outline-none"
                        placeholder="Search chats"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                      />
                    </label>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto p-2">
                    {loading && !conversations.length ? (
                      <p className="p-4 text-sm text-slate-500">Loading chats…</p>
                    ) : null}
                    {filteredConversations.map((conversation) => {
                      const online = conversation.participants.some((person) =>
                        onlineUserIds.includes(person.id),
                      );
                      return (
                        <button
                          key={conversation.id}
                          type="button"
                          onClick={() => selectConversation(conversation)}
                          className={
                            'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition ' +
                            (openChats.some((chat) => chat.id === conversation.id)
                              ? 'bg-blue-100 dark:bg-slate-800'
                              : 'hover:bg-white dark:hover:bg-slate-800')
                          }
                        >
                          <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#173f6b] text-xs font-bold text-white">
                            {avatarText(conversation.title)}
                            {online && (
                              <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white bg-emerald-500 dark:border-slate-900" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2">
                              <strong className="truncate text-sm text-slate-800 dark:text-slate-100">
                                {conversation.title}
                              </strong>
                              <small className="shrink-0 text-[10px] text-slate-400">
                                {formatTime(conversation.lastMessageAt)}
                              </small>
                            </span>
                            <span className="mt-1 flex items-center justify-between gap-2">
                              <span className="truncate text-xs text-slate-500">
                                {conversation.lastMessage}
                              </span>
                              {conversation.unreadCount > 0 && (
                                <span className="grid h-5 min-w-5 place-items-center rounded-full bg-blue-700 px-1 text-[10px] font-bold text-white">
                                  {conversation.unreadCount}
                                </span>
                              )}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                    {!loading && !filteredConversations.length && (
                      <p className="px-4 py-8 text-center text-xs text-slate-500">
                        No conversations yet. Start a new chat.
                      </p>
                    )}
                  </div>
                  <div className="border-t border-slate-200 px-4 py-3 text-xs text-slate-500 dark:border-slate-800">
                    Signed in as {fullName}
                  </div>
                </>
              )}
              {error && (
                <p role="alert" className="p-3 text-xs text-red-600">
                  {error}
                </p>
              )}
              {openChats.length > 0 && (
                <button
                  type="button"
                  className="border-t border-slate-200 p-2 text-xs font-semibold text-blue-700 dark:border-slate-800 dark:text-blue-300"
                  onClick={() => setDirectoryOpen(false)}
                >
                  Back to open chats
                </button>
              )}
            </section>
          )}
          {openChats.map((chat) => (
            <ConversationWindow
              key={chat.id}
              selectedConversation={conversations.find((item) => item.id === chat.id) || chat}
              currentUserId={currentUserId}
              fullName={fullName}
              visible={open && displayedChats.some((item) => item.id === chat.id)}
              refreshVersion={(refreshVersions[chat.id] || 0) + syncVersion}
              subscribeToMessages={subscribeToMessages}
              onDirectory={() => {
                setDirectoryOpen(true);
                setShowNewChat(false);
              }}
              onClose={() => closeConversation(chat.id)}
              onRead={markRead}
              onUpdate={refreshConversation}
            />
          ))}
        </div>
        <button
          type="button"
          className="staff-chat-launcher relative flex h-14 w-14 items-center justify-center rounded-full bg-[#173f6b] text-white shadow-xl transition hover:-translate-y-0.5 hover:bg-[#102f52] focus-visible:outline focus-visible:outline-4 focus-visible:outline-blue-300"
          onClick={() => {
            if (open && pinned) {
              setPinned(false);
              setOpen(false);
            } else {
              setPinned(true);
              setOpen(true);
            }
          }}
          aria-label={open ? 'Close Staff Chat' : 'Open Staff Chat'}
          aria-expanded={open}
          title="Staff Chat"
        >
          <span key={String(open)} className="staff-chat-launcher-icon grid place-items-center">
            {open ? <X size={23} /> : <MessageCircle size={24} />}
          </span>
          {unreadTotal > 0 && (
            <span
              key={unreadTotal}
              className="staff-chat-badge absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full border-2 border-white bg-red-600 px-1 text-[10px] font-bold text-white"
            >
              {unreadTotal > 99 ? '99+' : unreadTotal}
            </span>
          )}
          {onlineCount > 0 && !open && (
            <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-400" />
          )}
        </button>
      </div>
      {createPortal(
        <div
          className="pointer-events-none fixed right-4 top-4 z-[1500] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
          aria-live="polite"
          aria-label="New chat notifications"
        >
          {notifications.map((notification) => (
            <ChatNotificationToast
              key={notification.id}
              notification={notification}
              senderName={
                people.find((person) => person.id === notification.senderId)?.fullName ||
                'Staff member'
              }
              onDismiss={dismissNotification}
              onOpen={() => void openNotification(notification)}
            />
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

function ChatNotificationToast({
  notification,
  senderName,
  onDismiss,
  onOpen,
}: {
  notification: ChatNotification;
  senderName: string;
  onDismiss: (id: string) => void;
  onOpen: () => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(notification.id), 7000);
    return () => window.clearTimeout(timer);
  }, [notification.id, onDismiss]);

  return (
    <div className="staff-chat-reveal pointer-events-auto flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left"
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#173f6b] text-white">
          <MessageCircle size={20} />
        </span>
        <span className="min-w-0">
          <strong className="block break-words text-sm text-slate-900 dark:text-white">
            {senderName} sent a message
          </strong>
          <span className="text-xs text-slate-500">Staff Messenger · Just now</span>
        </span>
      </button>
      <button
        type="button"
        className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        aria-label="Dismiss notification"
        onClick={() => onDismiss(notification.id)}
      >
        <X size={16} />
      </button>
    </div>
  );
}

type ConversationWindowProps = {
  selectedConversation: ChatConversation;
  currentUserId: string;
  fullName: string;
  visible: boolean;
  refreshVersion: number;
  subscribeToMessages: (id: string, receive: (row: ChatInsert) => void) => () => void;
  onDirectory: () => void;
  onClose: () => void;
  onRead: (conversationId: string, messageId: string) => Promise<void>;
  onUpdate: (conversationId: string) => void;
};

function ConversationWindow({
  selectedConversation,
  currentUserId,
  fullName,
  visible,
  refreshVersion,
  subscribeToMessages,
  onDirectory,
  onClose,
  onRead,
  onUpdate,
}: ConversationWindowProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingMessage, setPendingMessage] = useState<ChatMessage | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState<string[]>([]);
  const [unsending, setUnsending] = useState(false);
  const oldestLoadedAtRef = useRef<string | null>(null);
  const [liveMessages, setLiveMessages] = useState<Array<ChatMessage & { sequence: number }>>([]);
  const liveSequence = useRef(0);
  const [newMessageIds, setNewMessageIds] = useState<string[]>([]);
  const knownMessageIdsRef = useRef<Set<string> | null>(null);
  const [body, setBody] = useState('');
  const [codeMode, setCodeMode] = useState(false);
  const [codeLanguage, setCodeLanguage] = useState('typescript');
  const [files, setFiles] = useState<File[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [typingName, setTypingName] = useState('');
  const [searching, setSearching] = useState(false);
  const [messageSearch, setMessageSearch] = useState('');
  const [attachmentPreview, setAttachmentPreview] = useState<ChatAttachment | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const typingChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const typingIdleTimerRef = useRef<number | null>(null);
  const remoteTypingTimerRef = useRef<number | null>(null);
  const lastTypingRef = useRef(0);
  const lastReadMessageRef = useRef('');
  const sendingRef = useRef(false);
  const conversationId = selectedConversation.id;

  useEffect(
    () =>
      subscribeToMessages(conversationId, (row) => {
        const senderName =
          row.senderId === currentUserId
            ? fullName
            : selectedConversation.participants.find((person) => person.id === row.senderId)
                ?.fullName || 'Staff member';
        const message = { ...row, senderName, attachments: [], sequence: ++liveSequence.current };
        if (row.unsentAt) {
          const removed = redactChatMessage(message, row.unsentAt);
          setMessages((current) => mergeChatHistory(current, [removed]));
          setLiveMessages((current) => current.filter((item) => item.id !== row.id));
          setSelectedMessageIds((current) => current.filter((id) => id !== row.id));
          return;
        }
        setLiveMessages((current) => mergeChatHistory(current, [message]));
        if (!knownMessageIdsRef.current?.has(row.id)) {
          setNewMessageIds((current) => [...current, row.id]);
          knownMessageIdsRef.current = new Set([...(knownMessageIdsRef.current || []), row.id]);
        }
      }),
    [
      conversationId,
      currentUserId,
      fullName,
      selectedConversation.participants,
      subscribeToMessages,
    ],
  );

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setLoading(true);
    const observedSequence = liveSequence.current;
    const knownSince = oldestLoadedAtRef.current;
    const historyPath =
      'chat/conversations/' +
      conversationId +
      '/messages?limit=60' +
      (knownSince ? '&knownSince=' + encodeURIComponent(knownSince) : '');
    void get<ChatMessagesResponse>(historyPath)
      .then(async (result) => {
        if (!active) return;
        const incoming = result.messages || [];
        const first = incoming[0]?.createdAt;
        if (first && (!knownSince || Date.parse(first) < Date.parse(knownSince))) {
          oldestLoadedAtRef.current = first;
        }
        const olderUnsent = new Map(
          (result.olderUnsent || []).map((message) => [message.id, message.unsentAt]),
        );
        const known = knownMessageIdsRef.current;
        if (known) {
          const added = incoming.filter((message) => !known.has(message.id));
          if (added.length) setNewMessageIds(added.map((message) => message.id));
        }
        knownMessageIdsRef.current = new Set([
          ...(known || []),
          ...incoming.map((message) => message.id),
        ]);
        setMessages((current) =>
          mergeChatHistory(
            current.map((message) => {
              const unsentAt = olderUnsent.get(message.id);
              return unsentAt ? redactChatMessage(message, unsentAt) : message;
            }),
            incoming,
          ),
        );
        // The server supplies authorized file URLs and authoritative history. Preserve
        // events that arrived after this request started so a slow fetch cannot hide them.
        setLiveMessages((current) =>
          current.filter((message) => message.sequence > observedSequence),
        );
        const latest = incoming[incoming.length - 1];
        if (
          latest &&
          document.visibilityState === 'visible' &&
          lastReadMessageRef.current !== latest.id
        ) {
          await onRead(conversationId, latest.id);
          if (active) {
            lastReadMessageRef.current = latest.id;
            void typingChannelRef.current?.send({
              type: 'broadcast',
              event: 'seen',
              payload: {},
            });
          }
        }
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Messages could not load.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [conversationId, onRead, refreshVersion, visible]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setTypingName('');
    const channel = supabase.channel('chat:' + conversationId + ':typing', {
      config: { private: true, broadcast: { self: false } },
    });
    typingChannelRef.current = channel;
    channel.on('broadcast', { event: 'typing' }, ({ payload }) => {
      const typing = payload as { userId?: string; fullName?: string; isTyping?: boolean };
      if (typing.userId === currentUserId) return;
      if (remoteTypingTimerRef.current !== null) {
        window.clearTimeout(remoteTypingTimerRef.current);
        remoteTypingTimerRef.current = null;
      }
      setTypingName(typing.isTyping ? typing.fullName || 'A staff member' : '');
      if (typing.isTyping) {
        remoteTypingTimerRef.current = window.setTimeout(() => {
          setTypingName('');
          remoteTypingTimerRef.current = null;
        }, 3500);
      }
    });
    // A private-channel receipt is only a signal to refetch authoritative server state.
    channel.on('broadcast', { event: 'seen' }, () => onUpdate(conversationId));
    channel.on('broadcast', { event: 'message-ready' }, () => onUpdate(conversationId));
    void supabase.realtime
      .setAuth()
      .then(() => {
        if (active) channel.subscribe();
      })
      .catch(() => {});
    return () => {
      active = false;
      if (typingIdleTimerRef.current !== null) window.clearTimeout(typingIdleTimerRef.current);
      if (remoteTypingTimerRef.current !== null) window.clearTimeout(remoteTypingTimerRef.current);
      typingIdleTimerRef.current = null;
      remoteTypingTimerRef.current = null;
      lastTypingRef.current = 0;
      typingChannelRef.current = null;
      void channel.send({
        type: 'broadcast',
        event: 'typing',
        payload: { userId: currentUserId, fullName, isTyping: false },
      });
      void supabase.removeChannel(channel);
    };
  }, [conversationId, currentUserId, fullName, onUpdate, visible]);

  const broadcastTyping = (isTyping: boolean) => {
    const channel = typingChannelRef.current;
    if (!channel) return;
    if (typingIdleTimerRef.current !== null) window.clearTimeout(typingIdleTimerRef.current);
    typingIdleTimerRef.current = null;
    const payload = { userId: currentUserId, fullName, isTyping };
    if (!isTyping || Date.now() - lastTypingRef.current > 900) {
      void channel.send({ type: 'broadcast', event: 'typing', payload });
      lastTypingRef.current = isTyping ? Date.now() : 0;
    }
    if (isTyping) {
      typingIdleTimerRef.current = window.setTimeout(() => {
        void channel.send({
          type: 'broadcast',
          event: 'typing',
          payload: { ...payload, isTyping: false },
        });
        typingIdleTimerRef.current = null;
        lastTypingRef.current = 0;
      }, 1500);
    }
  };

  useEffect(() => {
    if (!newMessageIds.length) return;
    const timer = window.setTimeout(() => setNewMessageIds([]), 450);
    return () => window.clearTimeout(timer);
  }, [newMessageIds]);

  const displayedMessages = useMemo(
    () =>
      mergeChatHistory(
        pendingMessage ? [pendingMessage] : [],
        mergeChatHistory<ChatMessage>(liveMessages, messages),
      ),
    [liveMessages, messages, pendingMessage],
  );
  const latestId = displayedMessages[displayedMessages.length - 1]?.id;
  useEffect(() => {
    if (!visible || searching) return;
    const frame = window.requestAnimationFrame(() => {
      messageListRef.current?.scrollTo({
        top: messageListRef.current.scrollHeight,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [latestId, searching, typingName, visible]);

  const visibleMessages = useMemo(() => {
    const term = searching ? messageSearch.trim().toLowerCase() : '';
    if (!term) return displayedMessages;
    return displayedMessages.filter((message) =>
      [message.body, message.senderName, ...message.attachments.map((file) => file.fileName)]
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
  }, [displayedMessages, messageSearch, searching]);

  const selectedMessages = displayedMessages.filter(
    (message) =>
      selectedMessageIds.includes(message.id) &&
      message.senderId === currentUserId &&
      !message.unsentAt &&
      pendingMessage?.id !== message.id,
  );

  const unsendSelected = async () => {
    if (unsending || !selectedMessages.length) return;
    const messageIds = selectedMessages.map((message) => message.id);
    if (!window.confirm('Remove ' + messageIds.length + ' selected message(s) for everyone?'))
      return;
    setUnsending(true);
    setError('');
    try {
      const result = await post<{ messageIds: string[]; unsentAt: string }>(
        'chat/conversations/' + conversationId + '/unsend',
        { messageIds },
      );
      const ids = new Set(result.messageIds);
      setMessages((current) =>
        mergeChatHistory(
          current,
          selectedMessages
            .filter((message) => ids.has(message.id))
            .map((message) => redactChatMessage(message, result.unsentAt)),
        ),
      );
      setLiveMessages((current) => current.filter((message) => !ids.has(message.id)));
      setSelectedMessageIds([]);
      setSelecting(false);
      onUpdate(conversationId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Messages could not be removed.');
    } finally {
      setUnsending(false);
    }
  };

  const receiptLabel = (message: ChatMessage) => {
    if (pendingMessage?.id === message.id) return 'Sending…';
    const receipts = Object.values(selectedConversation.readReceipts || {});
    const seen = receipts.filter(
      (value) => Date.parse(value) >= Date.parse(message.createdAt),
    ).length;
    return seen && seen === receipts.length ? 'Seen' : seen ? 'Seen by ' + seen : 'Sent';
  };

  const selectFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const incoming = Array.from(event.target.files || []);
    event.target.value = '';
    if (!incoming.length) return;
    const combined = [...files, ...incoming];
    if (combined.length > MAX_FILES) {
      setError('You can attach up to 10 files per message.');
      return;
    }
    if (
      combined.some(
        (file) =>
          file.size < 1 ||
          file.size > MAX_FILE_BYTES ||
          !allowedExtensions.has(fileExtension(file.name)),
      )
    ) {
      setError('One or more files are unsupported or exceed the 20 MB per-file limit.');
      return;
    }
    if (combined.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_BYTES) {
      setError('The combined attachments cannot exceed 50 MB.');
      return;
    }
    setError('');
    setFiles(combined);
  };

  const sendMessage = async () => {
    if (sendingRef.current) return;
    if (!body.trim() && !files.length) return;
    sendingRef.current = true;
    setSending(true);
    setError('');
    const optimistic: ChatMessage = {
      id: crypto.randomUUID(),
      conversationId,
      senderId: currentUserId,
      senderName: fullName,
      body,
      messageType: codeMode ? 'code' : 'text',
      codeLanguage: codeMode ? codeLanguage : null,
      createdAt: new Date().toISOString(),
      attachments: [],
    };
    setPendingMessage(optimistic);
    setNewMessageIds((current) => [...current, optimistic.id]);
    broadcastTyping(false);
    const uploadedPaths: string[] = [];
    let submitted = false;
    try {
      const attachments: Array<{
        storagePath: string;
        fileName: string;
        mimeType: string;
        sizeBytes: number;
      }> = [];
      for (const file of files) {
        const name = safeFileName(file.name);
        const mimeType = chatMimeType(file);
        const path = currentUserId + '/' + crypto.randomUUID() + '/' + name;
        const uploaded = await supabase.storage.from(CHAT_BUCKET).upload(path, file, {
          cacheControl: '3600',
          upsert: false,
          contentType: mimeType,
        });
        if (uploaded.error) throw uploaded.error;
        uploadedPaths.push(path);
        attachments.push({ storagePath: path, fileName: name, mimeType, sizeBytes: file.size });
      }
      const response = await post<{ messageId: string; createdAt: string }>(
        'chat/conversations/' + selectedConversation.id + '/messages',
        {
          clientMessageId: optimistic.id,
          body,
          messageType: codeMode ? 'code' : 'text',
          codeLanguage: codeMode ? codeLanguage : undefined,
          attachments,
        },
      );
      submitted = true;
      const confirmed = { ...optimistic, id: response.messageId, createdAt: response.createdAt };
      setMessages((current) => mergeChatHistory([confirmed], current));
      setPendingMessage(null);
      void typingChannelRef.current?.send({
        type: 'broadcast',
        event: 'message-ready',
        payload: {},
      });
      broadcastTyping(false);
      setBody('');
      setFiles([]);
      setCodeMode(false);
      onUpdate(selectedConversation.id);
    } catch (cause) {
      if (!submitted && uploadedPaths.length) {
        await supabase.storage
          .from(CHAT_BUCKET)
          .remove(uploadedPaths)
          .catch(() => undefined);
      }
      setError(cause instanceof Error ? cause.message : 'The message could not be sent.');
    } finally {
      setPendingMessage(null);
      sendingRef.current = false;
      setSending(false);
    }
  };

  return (
    <section
      className={
        (visible ? 'flex' : 'hidden') +
        ' staff-chat-panel relative min-w-0 shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-950'
      }
      aria-label={'Chat with ' + selectedConversation.title}
    >
      <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <button
          type="button"
          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          onClick={onDirectory}
          aria-label="Back to conversations"
        >
          ‹
        </button>
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#173f6b] text-xs font-bold text-white">
          {avatarText(selectedConversation.title)}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
            {selectedConversation.title}
          </h3>
          <p className="truncate text-xs text-slate-500" aria-live="polite">
            {typingName
              ? typingName + ' is typing…'
              : selectedConversation.participants.map((person) => person.fullName).join(', ')}
          </p>
        </div>
        <button
          type="button"
          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          onClick={() => setSearching((value) => !value)}
          title="Search messages"
          aria-label="Search messages"
        >
          <Search size={18} />
        </button>
        <button
          type="button"
          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          onClick={() => {
            setSelecting((value) => !value);
            setSelectedMessageIds([]);
          }}
          disabled={unsending}
          aria-pressed={selecting}
          aria-label="Select messages to unsend"
          title="Select messages to unsend"
        >
          <ListChecks size={18} />
        </button>
        <button
          type="button"
          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          onClick={onClose}
          disabled={sending || unsending}
          title="Close conversation"
          aria-label="Close conversation"
        >
          <X size={18} />
        </button>
      </div>
      {searching && (
        <input
          className="staff-chat-reveal input mx-3 my-2 !w-auto text-sm"
          placeholder="Search loaded messages or files"
          aria-label="Search messages"
          value={messageSearch}
          onChange={(event) => setMessageSearch(event.target.value)}
        />
      )}
      {selecting && (
        <div className="staff-chat-reveal flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-800">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
            {selectedMessages.length} selected
          </span>
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            disabled={!selectedMessages.length || unsending}
            onClick={() => void unsendSelected()}
          >
            {unsending ? <LoaderCircle size={15} className="animate-spin" /> : <Trash2 size={15} />}
            Unsend for everyone
          </button>
        </div>
      )}
      <div
        ref={messageListRef}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-4 dark:bg-slate-900/40"
      >
        {loading && !displayedMessages.length ? (
          <p className="text-center text-sm text-slate-500">Loading messages…</p>
        ) : null}
        {visibleMessages.map((message) => {
          const own = message.senderId === currentUserId;
          if (message.unsentAt) {
            return (
              <div key={message.id} className={'flex ' + (own ? 'justify-end' : 'justify-start')}>
                <p className="max-w-[90%] rounded-xl border border-dashed border-slate-300 px-3 py-2 text-xs italic text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  {message.senderName} has removed a message
                </p>
              </div>
            );
          }
          const selectable = selecting && own && pendingMessage?.id !== message.id;
          return (
            <div
              key={message.id}
              data-new-message={newMessageIds.includes(message.id) && !searching}
              className={
                'staff-chat-message flex items-center gap-2 ' +
                (own ? 'justify-end' : 'justify-start')
              }
            >
              {selectable && (
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 accent-[#173f6b]"
                  checked={selectedMessageIds.includes(message.id)}
                  disabled={
                    unsending ||
                    (!selectedMessageIds.includes(message.id) && selectedMessageIds.length >= 100)
                  }
                  aria-label={'Select message sent at ' + formatTime(message.createdAt)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setSelectedMessageIds((current) =>
                      checked
                        ? [...current, message.id].slice(0, 100)
                        : current.filter((id) => id !== message.id),
                    );
                  }}
                />
              )}
              <div
                className={
                  'max-w-[82%] rounded-2xl px-3 py-2 shadow-sm ' +
                  (own
                    ? 'rounded-br-md bg-[#173f6b] text-white'
                    : 'rounded-bl-md border border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100')
                }
              >
                {!own && (
                  <p className="mb-1 text-[11px] font-bold text-blue-700 dark:text-blue-300">
                    {message.senderName}
                  </p>
                )}
                {message.body &&
                  (message.messageType === 'code' ? (
                    <div className="overflow-hidden rounded-lg bg-slate-950 text-slate-100">
                      <div className="flex items-center gap-2 border-b border-slate-700 px-3 py-1.5 text-[10px] text-slate-400">
                        <Code2 size={12} />
                        {message.codeLanguage || 'code'}
                      </div>
                      <pre className="max-w-full overflow-x-auto p-3 text-xs leading-5">
                        <code>{message.body}</code>
                      </pre>
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-sm leading-5">
                      {message.body}
                    </p>
                  ))}
                {!message.body && !message.attachments.length && (
                  <p className="text-sm opacity-75">
                    {pendingMessage?.id === message.id
                      ? 'Sending attachment…'
                      : 'Loading attachment…'}
                  </p>
                )}
                {message.attachments.map((attachment) => (
                  <div key={attachment.id} className="mt-2">
                    {attachment.kind === 'image' ? (
                      <button
                        type="button"
                        className="block max-w-full text-left"
                        onClick={() => setAttachmentPreview(attachment)}
                        title={'Preview ' + attachment.fileName}
                        aria-label={'Preview ' + attachment.fileName}
                      >
                        <img
                          src={attachment.url}
                          alt={attachment.fileName}
                          className="max-h-52 max-w-full rounded-lg object-contain"
                        />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setAttachmentPreview(attachment)}
                        title={'Preview ' + attachment.fileName}
                        aria-label={'Preview ' + attachment.fileName}
                        className={
                          'flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left ' +
                          (own
                            ? 'border-white/20 bg-white/10 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100')
                        }
                      >
                        {attachment.kind === 'code' ? <Code2 size={17} /> : <FileText size={17} />}
                        <span className="min-w-0 flex-1">
                          <strong className="block truncate text-xs">{attachment.fileName}</strong>
                          <small className="text-[10px] opacity-70">
                            {formatFileSize(attachment.sizeBytes)}
                          </small>
                        </span>
                        <Eye size={14} className="shrink-0" />
                      </button>
                    )}
                  </div>
                ))}
                <p
                  className={
                    'mt-1 text-right text-[10px] ' + (own ? 'text-white/60' : 'text-slate-400')
                  }
                >
                  {formatTime(message.createdAt)}
                  {own && <span className="ml-2">{receiptLabel(message)}</span>}
                </p>
              </div>
            </div>
          );
        })}
        {searching &&
          messageSearch.trim() &&
          !visibleMessages.length &&
          displayedMessages.length > 0 && (
            <p className="py-6 text-center text-sm text-slate-500">No matching messages.</p>
          )}
        {typingName && !searching && (
          <div className="staff-chat-reveal flex justify-start" aria-hidden="true">
            <div className="flex items-center gap-1.5 rounded-2xl rounded-bl-md border border-slate-200 bg-white px-4 py-3 text-slate-500 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
              <span className="staff-chat-typing-dot" />
              <span className="staff-chat-typing-dot" />
              <span className="staff-chat-typing-dot" />
            </div>
          </div>
        )}
        {!displayedMessages.length && !loading && !typingName && (
          <p className="py-10 text-center text-sm text-slate-500">
            This conversation is ready. Send the first message.
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="px-4 pt-2 text-xs text-red-600">
          {error}
        </p>
      )}
      <div className="border-t border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-950">
        {files.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {files.map((file, index) => (
              <span
                key={file.name + index}
                className="staff-chat-reveal inline-flex max-w-full items-center gap-2 rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <span className="max-w-36 truncate">{file.name}</span>
                <button
                  type="button"
                  onClick={() =>
                    setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))
                  }
                  aria-label={'Remove ' + file.name}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        {codeMode && (
          <div className="mb-2 flex items-center gap-2">
            <Code2 size={15} className="text-slate-500" />
            <input
              className="input !min-h-8 !py-1 text-xs"
              value={codeLanguage}
              onChange={(event) => setCodeLanguage(event.target.value)}
              placeholder="Code language"
            />
            <button
              type="button"
              className="text-xs text-slate-500 underline"
              onClick={() => setCodeMode(false)}
            >
              Cancel code
            </button>
          </div>
        )}
        <textarea
          className="input min-h-20 resize-none text-sm"
          placeholder={codeMode ? 'Paste your code snippet…' : 'Write a message…'}
          value={body}
          disabled={sending}
          onChange={(event) => {
            const nextBody = event.target.value;
            setBody(nextBody);
            broadcastTyping(Boolean(nextBody.trim()));
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void sendMessage();
            }
          }}
        />
        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.zip,.js,.jsx,.ts,.tsx,.json,.py,.sql,.html,.css,.sh,.yaml,.yml,.xml,.java,.c,.cpp,.h,.go,.rs,.php,.rb,.swift,.kt,.dart"
              onChange={selectFiles}
            />
            <button
              type="button"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              onClick={() => fileInputRef.current?.click()}
              title="Attach images and files"
              aria-label="Attach images and files"
            >
              <Paperclip size={18} />
            </button>
            <button
              type="button"
              className={
                'rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800 ' +
                (codeMode ? 'text-blue-700' : 'text-slate-500')
              }
              onClick={() => setCodeMode((value) => !value)}
              title="Send code snippet"
              aria-label="Send code snippet"
            >
              <Code2 size={18} />
            </button>
            <span className="hidden text-[10px] text-slate-400 sm:inline">
              Images, documents and code files · up to 20 MB each
            </span>
          </div>
          <button
            type="button"
            className="staff-chat-send btn btn-primary !min-h-10 !px-4"
            disabled={sending || (!body.trim() && !files.length)}
            onClick={() => void sendMessage()}
          >
            {sending ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={16} />}
            Send
          </button>
        </div>
      </div>
      {attachmentPreview &&
        visible &&
        !displayedMessages.some(
          (message) => message.id === attachmentPreview.messageId && message.unsentAt,
        ) && (
          <ChatAttachmentPreview
            key={attachmentPreview.id}
            conversationId={conversationId}
            attachment={attachmentPreview}
            onClose={() => setAttachmentPreview(null)}
          />
        )}
    </section>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Code2,
  Download,
  FileText,
  LoaderCircle,
  MessageCircle,
  Paperclip,
  Plus,
  Search,
  Send,
  X,
} from 'lucide-react';
import { useAuth } from '../../components/AuthProvider';
import { get, post } from '../../lib/api';
import { supabase } from '../../lib/supabase';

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
  attachments: ChatAttachment[];
};

type ChatPeopleResponse = { people: ChatPerson[] };
type ChatConversationsResponse = { conversations: ChatConversation[] };
type ChatMessagesResponse = { messages: ChatMessage[] };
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
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [selectedConversation, setSelectedConversation] = useState<ChatConversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [search, setSearch] = useState('');
  const [showNewChat, setShowNewChat] = useState(false);
  const [peopleSearch, setPeopleSearch] = useState('');
  const [selectedPeople, setSelectedPeople] = useState<string[]>([]);
  const [groupTitle, setGroupTitle] = useState('');
  const [body, setBody] = useState('');
  const [codeMode, setCodeMode] = useState(false);
  const [codeLanguage, setCodeLanguage] = useState('typescript');
  const [files, setFiles] = useState<File[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [startingChat, setStartingChat] = useState(false);
  const [error, setError] = useState('');
  const [onlineCount, setOnlineCount] = useState(0);
  const [typingName, setTypingName] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const selectedConversationRef = useRef<string | null>(null);
  const typingChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const typingIdleTimerRef = useRef<number | null>(null);
  const remoteTypingTimerRef = useRef<number | null>(null);

  const eligible = roles.some((role) =>
    [
      'super_administrator',
      'finance_head',
      'finance_reviewer',
      'department_approver',
      'it_administrator',
    ].includes(role),
  );
  const unreadTotal = conversations.reduce(
    (sum, conversation) => sum + conversation.unreadCount,
    0,
  );

  useEffect(() => {
    selectedConversationRef.current = selectedConversation?.id || null;
  }, [selectedConversation?.id]);

  const loadConversations = useCallback(async () => {
    const result = await get<ChatConversationsResponse>('chat/conversations');
    setConversations(result.conversations || []);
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

  const loadMessages = useCallback(async (conversationId: string) => {
    const result = await get<ChatMessagesResponse>(
      'chat/conversations/' + conversationId + '/messages?limit=60',
    );
    if (selectedConversationRef.current === conversationId) {
      setMessages(result.messages || []);
    }
  }, []);

  const broadcastTyping = useCallback(
    (isTyping: boolean) => {
      const channel = typingChannelRef.current;
      if (!channel || !session) return;

      if (typingIdleTimerRef.current !== null) {
        window.clearTimeout(typingIdleTimerRef.current);
        typingIdleTimerRef.current = null;
      }

      const payload = {
        userId: session.user.id,
        fullName: identity?.fullName || 'Staff member',
        isTyping,
      };
      void channel.send({ type: 'broadcast', event: 'typing', payload });

      if (isTyping) {
        typingIdleTimerRef.current = window.setTimeout(() => {
          void channel.send({
            type: 'broadcast',
            event: 'typing',
            payload: { ...payload, isTyping: false },
          });
          typingIdleTimerRef.current = null;
        }, 1500);
      }
    },
    [identity?.fullName, session],
  );

  const markRead = useCallback(async (conversationId: string) => {
    await post('chat/conversations/' + conversationId + '/read', {});
    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === conversationId ? { ...conversation, unreadCount: 0 } : conversation,
      ),
    );
  }, []);

  useEffect(() => {
    if (!session || !eligible) return;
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
  }, [eligible, loadConversations, loadOnline, loadPeople, session]);

  useEffect(() => {
    if (!session || !eligible) return;
    const channel = supabase
      .channel('staff-chat-inbox:' + session.user.id)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages' },
        (payload) => {
          const row = payload.new as { conversation_id?: string };
          void loadConversations().catch(() => {});
          if (row.conversation_id && selectedConversationRef.current === row.conversation_id) {
            void loadMessages(row.conversation_id)
              .then(() => markRead(row.conversation_id!))
              .catch(() => {});
          }
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [eligible, loadConversations, loadMessages, markRead, session]);

  const currentUserId = session?.user.id;

  useEffect(() => {
    const conversationId = selectedConversation?.id;
    if (!currentUserId || !conversationId) {
      setTypingName('');
      return;
    }

    let active = true;
    setTypingName('');
    const channel = supabase.channel('chat:' + conversationId + ':typing', {
      config: { private: true, broadcast: { self: false } },
    });
    typingChannelRef.current = channel;

    channel.on('broadcast', { event: 'typing' }, ({ payload }) => {
      const typing = payload as {
        userId?: string;
        fullName?: string;
        isTyping?: boolean;
      };
      if (typing.userId === currentUserId) return;

      if (remoteTypingTimerRef.current !== null) {
        window.clearTimeout(remoteTypingTimerRef.current);
        remoteTypingTimerRef.current = null;
      }

      if (typing.isTyping) {
        setTypingName(typing.fullName || 'A staff member');
        remoteTypingTimerRef.current = window.setTimeout(() => {
          setTypingName('');
          remoteTypingTimerRef.current = null;
        }, 2200);
      } else {
        setTypingName('');
      }
    });

    void supabase.realtime
      .setAuth()
      .then(() => {
        if (active) channel.subscribe();
      })
      .catch(() => {
        if (active) setTypingName('');
      });

    return () => {
      active = false;
      if (typingChannelRef.current === channel) typingChannelRef.current = null;
      if (typingIdleTimerRef.current !== null) {
        window.clearTimeout(typingIdleTimerRef.current);
        typingIdleTimerRef.current = null;
      }
      if (remoteTypingTimerRef.current !== null) {
        window.clearTimeout(remoteTypingTimerRef.current);
        remoteTypingTimerRef.current = null;
      }
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, selectedConversation?.id]);

  useEffect(() => {
    if (!open || !session) return;
    void loadOnline().catch(() => {});
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadOnline().catch(() => {});
    }, 30000);
    return () => window.clearInterval(timer);
  }, [loadOnline, open, session]);

  useEffect(() => {
    const conversationId = selectedConversation?.id;
    if (!conversationId) {
      setMessages([]);
      return;
    }
    let active = true;
    setLoading(true);
    void loadMessages(conversationId)
      .then(() => {
        if (active) return markRead(conversationId);
        return undefined;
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
  }, [loadMessages, markRead, selectedConversation?.id]);

  useEffect(() => {
    messageListRef.current?.scrollTo({
      top: messageListRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [messages, selectedConversation?.id]);

  const filteredConversations = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return conversations;
    return conversations.filter((conversation) =>
      (conversation.title + ' ' + conversation.lastMessage).toLowerCase().includes(term),
    );
  }, [conversations, search]);

  const filteredPeople = useMemo(() => {
    const term = peopleSearch.trim().toLowerCase();
    return people.filter(
      (person) =>
        person.id !== session?.user.id &&
        (!term ||
          (person.fullName + ' ' + person.department + ' ' + person.roleLabel)
            .toLowerCase()
            .includes(term)),
    );
  }, [people, peopleSearch, session?.user.id]);

  const selectConversation = (conversation: ChatConversation) => {
    setSelectedConversation(conversation);
    setShowNewChat(false);
    setError('');
  };

  const startConversation = async () => {
    if (!selectedPeople.length) return;
    setStartingChat(true);
    setError('');
    try {
      const result = await post<{ conversation: ChatConversation }>('chat/conversations', {
        participantIds: selectedPeople,
        title: selectedPeople.length > 1 ? groupTitle.trim() || undefined : undefined,
      });
      await loadConversations();
      setSelectedConversation(result.conversation);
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
    if (!selectedConversation || sending) return;
    if (!body.trim() && !files.length) return;
    setSending(true);
    setError('');
    const uploadedPaths: string[] = [];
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
        const path = session!.user.id + '/' + crypto.randomUUID() + '/' + name;
        const uploaded = await supabase.storage.from(CHAT_BUCKET).upload(path, file, {
          cacheControl: '3600',
          upsert: false,
          contentType: mimeType,
        });
        if (uploaded.error) throw uploaded.error;
        uploadedPaths.push(path);
        attachments.push({ storagePath: path, fileName: name, mimeType, sizeBytes: file.size });
      }
      await post('chat/conversations/' + selectedConversation.id + '/messages', {
        body,
        messageType: codeMode ? 'code' : 'text',
        codeLanguage: codeMode ? codeLanguage : undefined,
        attachments,
      });
      broadcastTyping(false);
      setBody('');
      setFiles([]);
      setCodeMode(false);
      await Promise.all([loadMessages(selectedConversation.id), loadConversations()]);
      await markRead(selectedConversation.id);
    } catch (cause) {
      if (uploadedPaths.length) {
        await supabase.storage
          .from(CHAT_BUCKET)
          .remove(uploadedPaths)
          .catch(() => undefined);
      }
      setError(cause instanceof Error ? cause.message : 'The message could not be sent.');
    } finally {
      setSending(false);
    }
  };

  if (!session || !eligible) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-[90] flex flex-col items-end gap-3"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => {
        if (!pinned) setOpen(false);
      }}
    >
      {open && (
        <section
          className="flex h-[min(650px,calc(100dvh-6rem))] w-[min(860px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-950"
          aria-label="Staff Messenger"
        >
          <aside
            className={
              (selectedConversation || showNewChat ? 'hidden sm:flex' : 'flex') +
              ' w-[290px] shrink-0 flex-col border-r border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900'
            }
          >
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
                  setSelectedConversation(null);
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
                      (selectedConversation?.id === conversation.id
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
              Signed in as {identity?.fullName || 'Staff'}
            </div>
          </aside>

          <main
            className={
              (selectedConversation || showNewChat ? 'flex' : 'hidden sm:flex') +
              ' min-w-0 flex-1 flex-col bg-white dark:bg-slate-950'
            }
          >
            {showNewChat ? (
              <>
                <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                  <button
                    type="button"
                    className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 sm:hidden"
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
                    <label
                      key={person.id}
                      className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-3 hover:bg-slate-50 dark:hover:bg-slate-900"
                    >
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
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" title="Online" />
                      )}
                    </label>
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
            ) : selectedConversation ? (
              <>
                <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                  <button
                    type="button"
                    className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 sm:hidden"
                    onClick={() => setSelectedConversation(null)}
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
                        : selectedConversation.participants
                            .map((person) => person.fullName)
                            .join(', ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                    onClick={() => {
                      setSelectedConversation(null);
                      setShowNewChat(true);
                    }}
                    title="New message"
                  >
                    <Plus size={18} />
                  </button>
                </div>
                <div
                  ref={messageListRef}
                  className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-4 dark:bg-slate-900/40"
                >
                  {loading && !messages.length ? (
                    <p className="text-center text-sm text-slate-500">Loading messages…</p>
                  ) : null}
                  {messages.map((message) => {
                    const own = message.senderId === session.user.id;
                    return (
                      <div
                        key={message.id}
                        className={'flex ' + (own ? 'justify-end' : 'justify-start')}
                      >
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
                          {message.attachments.map((attachment) => (
                            <div key={attachment.id} className="mt-2">
                              {attachment.kind === 'image' ? (
                                <a href={attachment.url} target="_blank" rel="noreferrer">
                                  <img
                                    src={attachment.url}
                                    alt={attachment.fileName}
                                    className="max-h-52 max-w-full rounded-lg object-contain"
                                  />
                                </a>
                              ) : (
                                <a
                                  href={attachment.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className={
                                    'flex items-center gap-2 rounded-lg border px-3 py-2 ' +
                                    (own
                                      ? 'border-white/20 bg-white/10 text-white'
                                      : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100')
                                  }
                                >
                                  {attachment.kind === 'code' ? (
                                    <Code2 size={17} />
                                  ) : (
                                    <FileText size={17} />
                                  )}
                                  <span className="min-w-0 flex-1">
                                    <strong className="block truncate text-xs">
                                      {attachment.fileName}
                                    </strong>
                                    <small className="text-[10px] opacity-70">
                                      {formatFileSize(attachment.sizeBytes)}
                                    </small>
                                  </span>
                                  <Download size={14} />
                                </a>
                              )}
                            </div>
                          ))}
                          <p
                            className={
                              'mt-1 text-right text-[10px] ' +
                              (own ? 'text-white/60' : 'text-slate-400')
                            }
                          >
                            {formatTime(message.createdAt)}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                  {!messages.length && !loading && (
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
                          className="inline-flex max-w-full items-center gap-2 rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <span className="max-w-36 truncate">{file.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setFiles((current) =>
                                current.filter((_, itemIndex) => itemIndex !== index),
                              )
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
                    onChange={(event) => {
                      const nextBody = event.target.value;
                      setBody(nextBody);
                      broadcastTyping(Boolean(nextBody.trim()));
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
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
                      className="btn btn-primary !min-h-10 !px-4"
                      disabled={sending || (!body.trim() && !files.length)}
                      onClick={() => void sendMessage()}
                    >
                      {sending ? (
                        <LoaderCircle size={16} className="animate-spin" />
                      ) : (
                        <Send size={16} />
                      )}
                      Send
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                <span className="grid h-16 w-16 place-items-center rounded-full bg-blue-50 text-[#173f6b] dark:bg-slate-800 dark:text-blue-300">
                  <MessageCircle size={30} />
                </span>
                <h3 className="mt-4 font-semibold text-slate-900 dark:text-white">
                  Your staff conversations
                </h3>
                <p className="mt-1 max-w-xs text-sm text-slate-500">
                  Select a conversation or start a new message with Finance, Department Heads or IT.
                </p>
                <button
                  type="button"
                  className="btn btn-primary mt-4"
                  onClick={() => setShowNewChat(true)}
                >
                  <Plus size={16} />
                  New message
                </button>
              </div>
            )}
          </main>
        </section>
      )}
      <button
        type="button"
        className="relative flex h-14 w-14 items-center justify-center rounded-full bg-[#173f6b] text-white shadow-xl transition hover:-translate-y-0.5 hover:bg-[#102f52] focus-visible:outline focus-visible:outline-4 focus-visible:outline-blue-300"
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
        {open ? <X size={23} /> : <MessageCircle size={24} />}
        {unreadTotal > 0 && (
          <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full border-2 border-white bg-red-600 px-1 text-[10px] font-bold text-white">
            {unreadTotal > 99 ? '99+' : unreadTotal}
          </span>
        )}
        {onlineCount > 0 && !open && (
          <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-400" />
        )}
      </button>
    </div>
  );
}

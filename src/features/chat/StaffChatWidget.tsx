import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LoaderCircle, MessageCircle, Plus, Search, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../components/AuthProvider';
import { get, post } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import {
  openChatWindow,
  parseChatInsert,
  pushChatNotification,
  visibleChatWindows,
  type ChatView,
  type ChatInsert,
} from '../../../shared/chat-behavior';
import { ChatBackButton } from './ChatBackButton';
import { ConversationWindow } from './ConversationWindow';
import { ChatNotificationToast } from './ChatNotificationToast';
import { avatarText, formatTime } from './chat-display';
import type {
  ChatConversation,
  ChatConversationsResponse,
  ChatNotification,
  ChatOnlineResponse,
  ChatPeopleResponse,
  ChatPerson,
} from './chat-types';
import './staff-chat-motion.css';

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
  const [view, setView] = useState<ChatView>('inbox');
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [onlineCount, setOnlineCount] = useState(0);
  const [openChats, setOpenChats] = useState<ChatConversation[]>([]);
  // Keep in-flight deliveries and failed retries alive when a third chat is opened.
  const [held, setHeld] = useState<
    Record<string, { chat: ChatConversation; status: 'sending' | 'failed' }>
  >({});
  const onOutboxChange = useCallback(
    (chat: ChatConversation, status: 'sending' | 'failed' | null) => {
      setHeld((current) => {
        if ((current[chat.id]?.status ?? null) === status) return current;
        const next = { ...current };
        if (status) next[chat.id] = { chat, status };
        else delete next[chat.id];
        return next;
      });
    },
    [],
  );
  const [notifications, setNotifications] = useState<ChatNotification[]>([]);
  const notifiedIds = useRef(new Set<string>());
  const [search, setSearch] = useState('');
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

  // One deduplication path for socket events and messages missed while offline.
  const lastInbox = useRef<Map<string, string | null> | null>(null);
  const notify = useCallback(
    (notification: ChatNotification) => {
      const seen = notifiedIds.current;
      if (seen.has(notification.id) || notification.senderId === currentUserId) return;
      seen.add(notification.id);
      if (seen.size > 500) {
        const oldest = seen.values().next().value;
        if (oldest) seen.delete(oldest);
      }
      setNotifications((current) => pushChatNotification(current, notification));
    },
    [currentUserId],
  );
  const loadConversations = useCallback(async () => {
    const request = ++conversationRequest.current;
    const result = await get<ChatConversationsResponse>('chat/conversations');
    if (request !== conversationRequest.current) return;
    const next = result.conversations || [];
    const previous = lastInbox.current;
    lastInbox.current = new Map(next.map((chat) => [chat.id, chat.lastMessageId]));
    setConversations(next);
    if (!previous) return;
    for (const chat of next) {
      if (chat.lastMessageId && chat.lastMessageUnsent) dismissNotification(chat.lastMessageId);
      if (
        chat.unreadCount &&
        chat.lastMessageId &&
        !chat.lastMessageUnsent &&
        chat.lastMessageSenderId &&
        previous.get(chat.id) !== chat.lastMessageId
      ) {
        notify({
          id: chat.lastMessageId,
          conversationId: chat.id,
          senderId: chat.lastMessageSenderId,
        });
      }
    }
  }, [notify, dismissNotification]);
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

  // Coalesce the POST, database event and private-channel signals for the same send.
  // Realtime message bodies are rendered directly before this background refresh.
  const dirtyChats = useRef(new Set<string>());
  const refreshTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(refreshTimer.current), []);
  const refreshConversation = useCallback(
    (id: string) => {
      dirtyChats.current.add(id);
      if (refreshTimer.current !== undefined) return;
      refreshTimer.current = window.setTimeout(() => {
        refreshTimer.current = undefined;
        const ids = [...dirtyChats.current];
        dirtyChats.current.clear();
        setRefreshVersions((current) => {
          const next = { ...current };
          for (const chatId of ids) next[chatId] = (next[chatId] || 0) + 1;
          return next;
        });
        void loadConversations().catch(() => {});
      }, 100);
    },
    [loadConversations],
  );

  const markRead = useCallback(
    async (conversationId: string, messageId: string) => {
      await post('chat/conversations/' + conversationId + '/read', { throughMessageId: messageId });
      setNotifications((current) => current.filter((item) => item.id !== messageId));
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
      .channel('staff-chat-inbox:' + currentUserId, {
        config: { postgres_changes_options: { wait: true } },
      })
      .on('system', {}, ({ extension, status }) => {
        if (active && extension === 'postgres_changes' && status === 'error')
          setRealtimeConnected(false);
      })
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages' },
        (payload) => {
          if (!active) return;
          const row = parseChatInsert(payload.new);
          if (!row) return;
          // The payload is from membership-filtered Postgres Changes, not client Broadcast.
          liveListeners.current.get(row.conversationId)?.(row);
          // Avoid waiting for the full inbox lookup to show a verified insert.
          conversationRequest.current += 1;
          setConversations((current) => {
            const chat = current.find((item) => item.id === row.conversationId);
            if (
              !chat ||
              row.unsentAt ||
              chat.lastMessageId === row.id ||
              Date.parse(chat.lastMessageAt) > Date.parse(row.createdAt)
            )
              return current;
            const preview =
              row.messageType === 'code' ? 'Code snippet' : row.body.trim() || 'Attachment';
            return [
              {
                ...chat,
                lastMessage: preview.slice(0, 120),
                lastMessageId: row.id,
                lastMessageAt: row.createdAt,
                lastMessageSenderId: row.senderId,
                lastMessageUnsent: false,
                unreadCount: chat.unreadCount + Number(row.senderId !== currentUserId),
              },
              ...current.filter((item) => item.id !== chat.id),
            ];
          });
          refreshConversation(row.conversationId);
          if (row.senderId && row.senderId !== currentUserId && !row.unsentAt) {
            notify({ id: row.id, conversationId: row.conversationId, senderId: row.senderId });
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'chat_messages' },
        (payload) => {
          if (!active) return;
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
  }, [currentUserId, dismissNotification, loadConversations, notify, refreshConversation]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void Promise.all([loadConversations(), loadOnline()]).catch(() => {});
      setSyncVersion((value) => value + 1);
    };
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, realtimeConnected ? 30000 : 3000);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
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
    setNotifications((current) =>
      current.filter((item) => item.conversationId !== conversation.id),
    );
    setView('conversation');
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
      if (!chat) throw new Error('Conversation unavailable. Refresh your inbox.');
      selectConversation(chat);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Conversation could not open.');
      setOpen(true);
      setPinned(true);
      setView('inbox');
    }
  };

  const closeConversation = (id: string) => {
    setOpenChats((current) => current.filter((chat) => chat.id !== id));
    setView(view === 'both' && openChats.length > 1 ? 'conversation' : 'inbox');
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
      setSelectedPeople([]);
      setPeopleSearch('');
      setGroupTitle('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The conversation could not be created.');
    } finally {
      setStartingChat(false);
    }
  };

  const newChatButton = useRef<HTMLButtonElement>(null);
  const showConversations = () => {
    setView('inbox');
    requestAnimationFrame(() => newChatButton.current?.focus({ preventScroll: true }));
  };

  const showDirectory = view === 'inbox' || view === 'new';
  const panelWidth = Math.min(400, Math.max(0, viewportWidth - 32));
  const panelCount = Math.max(1, Math.floor((viewportWidth - 20) / (panelWidth + 12)));
  const mountedChats = [
    ...openChats,
    ...Object.values(held)
      .map((item) => item.chat)
      .filter((chat) => !openChats.some((item) => item.id === chat.id)),
  ];
  const displayedChats = visibleChatWindows(openChats, view, panelCount);
  const canShowBoth = openChats.length > 1 && panelCount > 1;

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
              {view === 'new' ? (
                <>
                  <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                    <ChatBackButton onClick={showConversations} />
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
                        void loadPeople().catch(() =>
                          setError('Could not refresh the staff list.'),
                        );
                        setView('new');
                      }}
                      ref={newChatButton}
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
                                {held[conversation.id]?.status === 'failed'
                                  ? 'Message unconfirmed · Retry'
                                  : held[conversation.id]
                                    ? 'Sending…'
                                    : conversation.lastMessage}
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
              {view === 'inbox' && openChats.length > 0 && (
                <button
                  type="button"
                  className="border-t border-slate-200 p-2 text-xs font-semibold text-blue-700 dark:border-slate-800 dark:text-blue-300"
                  onClick={() => setView(canShowBoth ? 'both' : 'conversation')}
                >
                  {canShowBoth ? 'Show both chats' : 'Resume chat'}
                </button>
              )}
            </section>
          )}
          {mountedChats.map((chat) => (
            <ConversationWindow
              key={chat.id}
              selectedConversation={conversations.find((item) => item.id === chat.id) || chat}
              currentUserId={currentUserId}
              fullName={fullName}
              visible={open && displayedChats.some((item) => item.id === chat.id)}
              refreshVersion={(refreshVersions[chat.id] || 0) + syncVersion}
              realtimeConnected={realtimeConnected}
              subscribeToMessages={subscribeToMessages}
              onDirectory={showConversations}
              onClose={() => closeConversation(chat.id)}
              onRead={markRead}
              onUpdate={refreshConversation}
              onOutboxChange={onOutboxChange}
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

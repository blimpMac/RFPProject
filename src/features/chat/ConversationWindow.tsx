import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Code2,
  Eye,
  FileText,
  LoaderCircle,
  ListChecks,
  Paperclip,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { ChatAttachmentPreview } from './ChatAttachmentPreview';
import { get, post } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import {
  mergeChatHistory,
  redactChatMessage,
  type ChatInsert,
} from '../../../shared/chat-behavior';
import {
  chatUploadMimeType,
  isAllowedChatFileName,
  safeChatFileName,
  STAFF_CHAT_BUCKET as CHAT_BUCKET,
  STAFF_CHAT_MAX_FILE_BYTES as MAX_FILE_BYTES,
  STAFF_CHAT_MAX_FILES_PER_MESSAGE as MAX_FILES,
  STAFF_CHAT_MAX_TOTAL_BYTES as MAX_TOTAL_BYTES,
} from '../../../shared/chat-attachment-policy';
import { avatarText, formatFileSize, formatTime } from './chat-display';
import type {
  ChatAttachment,
  ChatConversation,
  ChatMessage,
  ChatMessagesResponse,
} from './chat-types';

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

export function ConversationWindow({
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
  const [historyError, setHistoryError] = useState('');
  const [typingName, setTypingName] = useState('');
  const [searching, setSearching] = useState(false);
  const [messageSearch, setMessageSearch] = useState('');
  const [attachmentPreview, setAttachmentPreview] = useState<ChatAttachment | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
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
        setHistoryError('');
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
        const confirmedIds = new Set(incoming.map((message) => message.id));
        setLiveMessages((current) =>
          current.filter(
            (message) =>
              !olderUnsent.has(message.id) &&
              (message.sequence > observedSequence || !confirmedIds.has(message.id)),
          ),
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
        if (active)
          setHistoryError(cause instanceof Error ? cause.message : 'Messages could not load.');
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
        (file) => file.size < 1 || file.size > MAX_FILE_BYTES || !isAllowedChatFileName(file.name),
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
    let posting = false;
    try {
      const attachments: Array<{
        storagePath: string;
        fileName: string;
        mimeType: string;
        sizeBytes: number;
      }> = [];
      for (const file of files) {
        const name = safeChatFileName(file.name);
        const mimeType = chatUploadMimeType(file.name, file.type);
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
      posting = true;
      const submit = () =>
        post<{ messageId: string; createdAt: string }>(
          'chat/conversations/' + selectedConversation.id + '/messages',
          {
            clientMessageId: optimistic.id,
            body,
            messageType: codeMode ? 'code' : 'text',
            codeLanguage: codeMode ? codeLanguage : undefined,
            attachments,
          },
        );

      // Retry a network interruption once using the same ID and uploaded files.
      const response = await submit().catch((cause: unknown) => {
        if (cause instanceof TypeError && navigator.onLine) return submit();
        throw cause;
      });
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
      // A lost HTTP response can still mean the transaction committed.
      if (posting) onUpdate(conversationId);
      if (!posting && uploadedPaths.length) {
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
      requestAnimationFrame(() => {
        if (document.activeElement === document.body)
          composerRef.current?.focus({ preventScroll: true });
      });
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
                    {attachment.kind === 'image' && attachment.url ? (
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
      {(error || historyError) && (
        <p role="alert" className="px-4 pt-2 text-xs text-red-600">
          {error || historyError}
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
                  disabled={sending}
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
              disabled={sending}
              maxLength={40}
              value={codeLanguage}
              onChange={(event) => setCodeLanguage(event.target.value)}
              placeholder="Code language"
            />
            <button
              type="button"
              className="text-xs text-slate-500 underline"
              disabled={sending}
              onClick={() => setCodeMode(false)}
            >
              Cancel code
            </button>
          </div>
        )}
        <textarea
          ref={composerRef}
          maxLength={20000}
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
              disabled={sending}
              onChange={selectFiles}
            />
            <button
              type="button"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              disabled={sending}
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
              disabled={sending}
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

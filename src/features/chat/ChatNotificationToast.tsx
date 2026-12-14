import { useEffect } from 'react';
import { MessageCircle, X } from 'lucide-react';
import type { ChatNotification } from './chat-types';

export function ChatNotificationToast({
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

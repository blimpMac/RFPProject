import { ChevronLeft } from 'lucide-react';

export function ChatBackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Back to conversations"
      title="Back to conversations"
      className="focus-ring grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-slate-300 bg-blue-50 text-blue-900 hover:bg-blue-100 active:bg-blue-200 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 dark:active:bg-slate-600"
      onClick={onClick}
    >
      <ChevronLeft aria-hidden="true" size={22} strokeWidth={2.4} />
    </button>
  );
}

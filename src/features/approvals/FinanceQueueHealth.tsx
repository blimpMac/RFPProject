import { AlertTriangle, CalendarClock, FileCheck2, WalletCards } from 'lucide-react';
import type { ReactNode } from 'react';
import type { QueueFocus } from './workflow';

export type FinanceQueueCounts = {
  member: number;
  hardcopy: number;
  processing: number;
  overdue: number;
};

export function FinanceQueueHealth({
  queueFocus,
  counts,
  onFocus,
}: {
  queueFocus: QueueFocus;
  counts: FinanceQueueCounts;
  onFocus: (focus: QueueFocus) => void;
}) {
  return (
    <div className="queue-health-container">
      <section className="queue-health-grid" aria-label="Finance queue health">
        <QueueHealthCard
          active={queueFocus === 'member'}
          count={counts.member}
          icon={<WalletCards size={18} />}
          label="Finance member review"
          detail="At least one member approval"
          onClick={() => onFocus('member')}
        />
        <QueueHealthCard
          active={queueFocus === 'hardcopy'}
          count={counts.hardcopy}
          icon={<FileCheck2 size={18} />}
          label="Hard-copy verification"
          detail="Required before processing"
          tone="warning"
          onClick={() => onFocus('hardcopy')}
        />
        <QueueHealthCard
          active={queueFocus === 'processing'}
          count={counts.processing}
          icon={<CalendarClock size={18} />}
          label="3-day processing"
          detail="Requests within the processing window"
          tone="green"
          onClick={() => onFocus('processing')}
        />
        <QueueHealthCard
          active={queueFocus === 'overdue'}
          count={counts.overdue}
          icon={<AlertTriangle size={18} />}
          label="Overdue requests"
          detail="Prioritize immediate follow-up"
          tone="warning"
          onClick={() => onFocus('overdue')}
        />
      </section>
    </div>
  );
}

function QueueHealthCard({
  active,
  count,
  detail,
  icon,
  label,
  onClick,
  tone = 'blue',
}: {
  active: boolean;
  count: number;
  detail: string;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  tone?: 'blue' | 'warning' | 'amber' | 'violet' | 'green';
}) {
  return (
    <button
      type="button"
      className={`queue-health-card ${active ? 'queue-health-card-active' : ''}`}
      data-tone={tone}
      onClick={onClick}
      aria-pressed={active}
    >
      <span className="queue-health-icon">{icon}</span>
      <span className="min-w-0 flex-1 text-left">
        <strong>{label}</strong>
        <small>{detail}</small>
      </span>
      <span className="queue-health-count">{count}</span>
    </button>
  );
}

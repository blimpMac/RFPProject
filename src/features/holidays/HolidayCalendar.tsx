import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CalendarCheck2,
  CalendarDays,
  CalendarPlus2,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  Info,
  LockKeyhole,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  canManageHolidays,
  dateIssue,
  nameIssue,
  validDay,
  type Holiday,
  type HolidayChange,
} from '../../../shared/domain/custom-holidays';
import {
  builtInHolidayName,
  nextPhilippineWorkingDay,
} from '../../../shared/utils/philippine-holidays';
import { addManilaCalendarDays, manilaReceiptSchedule } from '../../../shared/utils/processing-sla';
import { HolidayNotice } from './HolidayNotice';
import './holidays.css';

type Props = {
  today: string;
  roles: readonly string[];
  holidays: Holiday[];
  save: (change: HolidayChange) => Promise<void>;
};
type Editor =
  { kind: 'add'; day: string } | { kind: 'edit' | 'remove'; day: string; original: Holiday };
const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(day + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...options });
const label = (day: string) =>
  format(day, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const monthName = (month: string) => format(month + '-01', { month: 'long', year: 'numeric' });
const dateSet = (holidays: Holiday[]) => new Set(holidays.map((h) => h.day));
const monthsAway = (month: string, distance: number) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + distance, 1)).toISOString().slice(0, 7);
};
const outsideCalendar = (day: string) => !['2026', '2027'].includes(day.slice(0, 4));

function CalendarGrid({
  month,
  move,
  today,
  holidays,
  editable,
  open,
}: {
  month: string;
  move: (value: string) => void;
  today: string;
  holidays: Holiday[];
  editable: boolean;
  open: (value: Editor) => void;
}) {
  const first = month + '-01';
  const offset = new Date(first + 'T00:00:00Z').getUTCDay();
  const [y, m] = month.split('-').map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const entries = new Map(holidays.map((h) => [h.day, h]));
  const monthHolidays = Array.from({ length: count }, (_, index) => {
    const day = month + '-' + String(index + 1).padStart(2, '0');
    const name = builtInHolidayName(day) || entries.get(day)?.name;
    return { day, name, custom: entries.has(day) };
  }).filter((h) => h.name);
  return (
    <section className="hc-card hc-calendar" aria-label="Monthly calendar">
      <div className="hc-month">
        <h2 aria-live="polite">{monthName(month)}</h2>
        <div className="hc-actions">
          <button className="hc-btn hc-today" onClick={() => move(today.slice(0, 7))}>
            Today
          </button>
          <button
            className="hc-btn hc-square"
            aria-label="Previous month"
            disabled={month === '1000-01'}
            onClick={() => move(monthsAway(month, -1))}
          >
            <ChevronLeft />
          </button>
          <button
            className="hc-btn hc-square"
            aria-label="Next month"
            disabled={month === '9998-12'}
            onClick={() => move(monthsAway(month, 1))}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="hc-grid">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
          <span className="hc-dow" key={day}>
            {day}
          </span>
        ))}
        {Array.from({ length: Math.ceil((count + offset) / 7) * 7 }, (_, i) => {
          const date = addManilaCalendarDays(first, i - offset);
          const day = i - offset + 1;
          if (day < 1 || day > count)
            return (
              <span className="hc-cell hc-out" key={i} aria-hidden="true">
                {new Date(date + 'T00:00:00Z').getUTCDate()}
              </span>
            );
          const entry = entries.get(date);
          const national = builtInHolidayName(date);
          const kind = entry
            ? 'custom'
            : national
              ? 'ph'
              : i % 7 === 0 || i % 7 === 6
                ? 'weekend'
                : 'open';
          const text = entry?.name || national || '';
          const active = editable && (kind === 'custom' || kind === 'open');
          const title = label(date) + (text ? ', ' + text : kind === 'weekend' ? ', weekend' : '');
          const body = (
            <>
              <span className="hc-number">{day}</span>
              {text && (
                <span className="hc-tag">
                  <i />
                  <span>{text}</span>
                </span>
              )}
            </>
          );
          const props = {
            className: 'hc-cell hc-' + kind,
            'aria-current': date === today ? ('date' as const) : undefined,
            title,
          };
          return active ? (
            <button
              key={date}
              {...props}
              aria-label={(entry ? 'Edit ' : 'Add holiday on ') + title}
              onClick={() =>
                open(
                  entry ? { kind: 'edit', day: date, original: entry } : { kind: 'add', day: date },
                )
              }
            >
              {body}
            </button>
          ) : (
            <span key={date} {...props} role="img" aria-label={title}>
              {body}
            </span>
          );
        })}
      </div>
      <div className="hc-key">
        <span>
          <i className="hc-weekend" />
          Weekend
        </span>
        <span>
          <i className="hc-ph" />
          National
        </span>
        <span>
          <i className="hc-custom" />
          Custom holiday
        </span>
      </div>
      {monthHolidays.length > 0 && (
        <ul className="hc-month-list" aria-label={'Holidays in ' + monthName(month)}>
          {monthHolidays.map((h) => (
            <li key={h.day} className={h.custom ? 'hc-local' : ''}>
              <time dateTime={h.day}>{format(h.day, { month: 'short', day: 'numeric' })}</time>
              <span>{h.name}</span>
            </li>
          ))}
        </ul>
      )}
      {outsideCalendar(first) && (
        <div className="hc-warning">
          <CircleAlert />
          Built-in Philippine dates cover 2026 and 2027 only.
        </div>
      )}
    </section>
  );
}

function Deadline({ holidays, today }: { holidays: Holiday[]; today: string }) {
  const [manualReceipt, setReceived] = useState<string | null>(null);
  const received = manualReceipt ?? today;
  const [time, setTime] = useState('09:00');
  const at = validDay(received) && time ? received + 'T' + time + '+08:00' : '';
  const dates = dateSet(holidays);
  const plan = at ? manilaReceiptSchedule(at, dates) : null;
  const usual = at ? manilaReceiptSchedule(at).day3 : '';
  const affected = plan
    ? holidays.filter(
        (h) => h.day >= received && h.day < plan.day3 && (h.day !== received || !plan.afterCutoff),
      )
    : [];
  return (
    <section className="hc-card hc-deadline" aria-labelledby="preview-title">
      <h2 id="preview-title">
        <Clock3 />
        Deadline preview
      </h2>
      <p>Try the date and time Finance receives the originals after all approvals.</p>
      <div className="hc-inputs">
        <label>
          Receipt date
          <input
            type="date"
            min="1000-01-01"
            max="9998-12-31"
            value={received}
            onChange={(e) => setReceived(e.target.value)}
          />
        </label>
        <label>
          Time (Manila)
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
      </div>
      <div aria-live="polite">
        {plan ? (
          <>
            <ol>
              {[plan.day1, nextPhilippineWorkingDay(plan.day1, false, dates), plan.day3].map(
                (date, i) => (
                  <li key={i}>
                    <span>
                      Day {i + 1}
                      {i === 2 ? ' · Due' : ''}
                    </span>
                    <strong>{label(date)}</strong>
                  </li>
                ),
              )}
            </ol>
            {usual !== plan.day3 && (
              <div className="hc-impact">
                <strong>Without custom holidays</strong> {label(usual)}
                <p>
                  Skipped{' '}
                  {affected
                    .map(
                      (h) =>
                        h.name + ' (' + format(h.day, { month: 'short', day: 'numeric' }) + ')',
                    )
                    .join(', ')}
                  .
                </p>
              </div>
            )}
            {(outsideCalendar(plan.day3) || outsideCalendar(received)) && (
              <p className="hc-warning">Built-in holidays cover 2026 and 2027 only.</p>
            )}
          </>
        ) : (
          <p>Enter a valid date and time to see all three days.</p>
        )}
      </div>
      <div className="hc-footnote">
        <Info />
        <p>
          <b>3:00 PM cutoff</b>
          <br />
          At or after 3:00 PM, Day 1 moves to the next working day. Weekends and holidays are
          skipped.
        </p>
      </div>
    </section>
  );
}

function EditorDialog({
  editor,
  holidays,
  close,
  commit,
}: {
  editor: Editor;
  holidays: Holiday[];
  close: () => void;
  commit: (change: HolidayChange) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const original = editor.kind !== 'add' ? editor.original : undefined;
  const remove = editor.kind === 'remove';
  const [day, setDay] = useState(editor.day);
  const [name, setName] = useState(original?.name || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tried, setTried] = useState(false);
  const dateError = dateIssue(day, holidays, original);
  const nameError = nameIssue(name);
  const validDate = validDay(day) && !dateError;
  const noChange = original && original.day === day && original.name === name.trim();
  const comparisonDay = remove ? editor.day : day;
  const moment = comparisonDay + 'T09:00:00+08:00';
  const remaining = holidays.filter((h) => h.day !== original?.day);
  const before = validDate ? manilaReceiptSchedule(moment, dateSet(holidays)).day3 : '';
  const after = validDate
    ? manilaReceiptSchedule(moment, dateSet(remove ? remaining : [...remaining, { day, name }]))
        .day3
    : '';
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    (
      el.querySelector(
        remove ? 'button.hc-cancel' : editor.day ? 'input[type=text]' : 'input[type=date]',
      ) as HTMLElement
    )?.focus();
    return () => el.close();
  }, [remove, editor.day]);
  return (
    <dialog
      ref={ref}
      className="hc-dialog"
      aria-labelledby="hc-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          setTried(true);
          if (!remove && (nameError || dateError || noChange)) return;
          setBusy(true);
          setError('');
          const holiday = { day, name: name.trim() };
          try {
            await commit(
              editor.kind === 'remove'
                ? { action: 'remove', original: editor.original }
                : editor.kind === 'edit'
                  ? { action: 'edit', original: editor.original, holiday }
                  : { action: 'add', holiday },
            );
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save. Try again.');
            setBusy(false);
          }
        }}
        noValidate
      >
        <div className="hc-dialog-head">
          <h2 id="hc-dialog-title">
            {remove ? 'Remove holiday?' : original ? 'Edit custom holiday' : 'Add custom holiday'}
          </h2>
          <button
            type="button"
            className="hc-icon"
            aria-label="Close"
            onClick={close}
            disabled={busy}
          >
            <X />
          </button>
        </div>
        {remove ? (
          <p className="hc-question">
            <b>{name}</b> on <b>{label(day)}</b> will be removed from both companies’ calendars.
          </p>
        ) : (
          <>
            <p>
              This applies to Greenlight and GEMCOR. Requestors see the name three days ahead and on
              the holiday.
            </p>
            <label>
              Holiday date
              <input
                required
                type="date"
                min="1000-01-01"
                max="9998-12-31"
                value={day}
                onChange={(e) => {
                  setDay(e.target.value);
                  setError('');
                }}
                aria-invalid={!!dateError && (tried || !!day)}
                aria-describedby="hc-date-error"
              />
            </label>
            <div id="hc-date-error" className="hc-error" role="alert">
              {(tried || day) && dateError}
            </div>
            <label>
              Holiday name
              <input
                type="text"
                required
                value={name}
                maxLength={80}
                placeholder="Enter a holiday name"
                onChange={(e) => {
                  setName(e.target.value);
                  setError('');
                }}
                aria-invalid={tried && !!nameError}
                aria-describedby="hc-name-error"
              />
            </label>
            <div id="hc-name-error" className="hc-error" role="alert">
              {tried && nameError}
            </div>
          </>
        )}
        {validDate && (
          <div className="hc-impact" aria-live="polite">
            <strong>Day 3 deadline</strong>
            <p>For a receipt on {label(comparisonDay)} before 3:00 PM</p>
            <div className="hc-shift">
              {before === after ? (
                <b>Unchanged · {label(after)}</b>
              ) : (
                <>
                  <span>{label(before)}</span>
                  <ArrowRight aria-label="moves to" />
                  <b>{label(after)}</b>
                </>
              )}
            </div>
          </div>
        )}
        <p className="hc-hint">Existing request deadlines stay unchanged.</p>
        {error && (
          <div role="alert" className="hc-error">
            {error}
          </div>
        )}
        <div className="hc-actions">
          <button className="hc-btn hc-cancel" type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className={'hc-btn ' + (remove ? 'hc-danger' : 'hc-primary')}
            type="submit"
            disabled={busy || (!remove && (!!noChange || (!!dateError && !!day)))}
          >
            {busy
              ? 'Saving…'
              : remove
                ? 'Remove holiday'
                : original
                  ? 'Save changes'
                  : 'Save holiday'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function HolidayCalendar({ roles, holidays, save, today }: Props) {
  const [selectedMonth, selectMonth] = useState<string | null>(null);
  const month = selectedMonth ?? today.slice(0, 7);
  const move = (value: string) => selectMonth(value === today.slice(0, 7) ? null : value);
  const [editor, open] = useState<Editor | null>(null);
  const [notice, notify] = useState('');
  const editable = canManageHolidays(roles);
  const calendar = useRef<HTMLDivElement>(null);
  const showMonth = (day: string) => {
    move(day.slice(0, 7));
    calendar.current?.scrollIntoView({ block: 'nearest' });
  };
  const commit = async (change: HolidayChange) => {
    if (!editable) throw new Error('Only the Finance Head can change holidays.');
    await save(change);
    const entry = change.action === 'remove' ? change.original : change.holiday;
    open(null);
    move(entry.day.slice(0, 7));
    notify(
      entry.name +
        ' ' +
        { add: 'added', edit: 'updated', remove: 'removed' }[change.action] +
        ' · ' +
        label(entry.day),
    );
  };
  return (
    <div className="hc">
      <div className="hc-title">
        <div>
          <h1>Holiday calendar</h1>
          <p>
            {editable ? 'Manage non-working days' : 'Non-working days'} for Greenlight and GEMCOR.
          </p>
        </div>
        {editable ? (
          <button className="hc-btn hc-primary" onClick={() => open({ kind: 'add', day: '' })}>
            <Plus />
            Add holiday
          </button>
        ) : (
          <span className="hc-read">
            <LockKeyhole />
            View only · Finance Head can edit
          </span>
        )}
      </div>
      <HolidayNotice today={today} holidays={holidays} />
      {notice && (
        <div className="hc-notice" role="status">
          <Check />
          <span>{notice}</span>
          <button className="hc-icon" aria-label="Dismiss" onClick={() => notify('')}>
            <X />
          </button>
        </div>
      )}
      <div className="hc-layout">
        <div ref={calendar}>
          <CalendarGrid
            month={month}
            today={today}
            move={move}
            holidays={holidays}
            editable={editable}
            open={open}
          />
          <p className="hc-help">
            <CalendarPlus2 />
            {editable
              ? 'Select a working day to add a holiday. Select a custom holiday to edit it.'
              : 'Only the Finance Head can add, edit or remove custom holidays.'}
          </p>
        </div>
        <aside>
          <section className="hc-card hc-saved">
            <h2>
              <CalendarCheck2 />
              Custom holidays <span className="hc-count">{holidays.length}</span>
            </h2>
            {!holidays.length ? (
              <div className="hc-empty">
                <CalendarDays />
                <div>
                  <b>No custom holidays yet</b>
                  <p>
                    {editable
                      ? 'Choose a date on the calendar to add one.'
                      : 'Only weekends and built-in holidays are excluded.'}
                  </p>
                </div>
              </div>
            ) : (
              <ul>
                {holidays.map((h) => (
                  <li key={h.day}>
                    <button
                      className="hc-event"
                      title="Show month"
                      onClick={() => showMonth(h.day)}
                    >
                      <b>{h.name}</b>
                      <span>
                        {label(h.day)} ·{' '}
                        <strong className={h.day === today ? 'hc-active-label' : ''}>
                          {h.day < today ? 'Past' : h.day === today ? 'Active today' : 'Scheduled'}
                        </strong>
                      </span>
                    </button>
                    {editable && (
                      <>
                        <button
                          className="hc-icon"
                          aria-label={'Edit ' + h.name}
                          onClick={() => open({ kind: 'edit', original: h, day: h.day })}
                        >
                          <Pencil />
                        </button>
                        <button
                          className="hc-icon hc-delete"
                          aria-label={'Remove ' + h.name}
                          onClick={() => open({ kind: 'remove', original: h, day: h.day })}
                        >
                          <Trash2 />
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <Deadline holidays={holidays} today={today} />
        </aside>
      </div>
      {editable && editor && (
        <EditorDialog
          editor={editor}
          holidays={holidays}
          close={() => open(null)}
          commit={commit}
        />
      )}
    </div>
  );
}

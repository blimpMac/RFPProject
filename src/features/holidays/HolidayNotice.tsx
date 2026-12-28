import { BellRing, CalendarDays } from 'lucide-react';
import type { Holiday } from '../../../shared/domain/custom-holidays';
import { holidayNotices } from '../../../shared/domain/holiday-notices';
import './holiday-notice.css';

const date = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
export function HolidayNotice({
  today,
  holidays,
}: {
  today: string;
  holidays: readonly Holiday[];
}) {
  const events = holidayNotices(today, holidays);
  const active = events[0]?.daysAway === 0;
  return (
    <div className="rfp-holiday-alert" role="status" aria-live="polite" aria-atomic="true">
      {events.length > 0 && (
        <div className={'rfp-holiday-panel' + (active ? ' is-holiday' : '')}>
          <div className="rfp-holiday-label">
            {active ? <CalendarDays aria-hidden="true" /> : <BellRing aria-hidden="true" />}
            <div>
              <strong>
                {active
                  ? 'Holiday today'
                  : events.length > 1
                    ? 'Upcoming holidays'
                    : 'Upcoming holiday'}
              </strong>
              <div>
                {active
                  ? 'Today is a non-working day for Finance.'
                  : 'Holidays are excluded from Finance processing time.'}
              </div>
            </div>
          </div>
          <ul>
            {events.map((event) => (
              <li key={event.day} className={event.daysAway === 0 ? 'is-today' : ''}>
                <span>
                  {event.daysAway === 0
                    ? 'Today'
                    : event.daysAway === 1
                      ? 'Tomorrow'
                      : 'In ' + event.daysAway + ' days'}
                </span>
                <div>
                  <strong>{event.name}</strong>
                  <time dateTime={event.day}>
                    {date.format(new Date(event.day + 'T00:00:00Z'))}
                  </time>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

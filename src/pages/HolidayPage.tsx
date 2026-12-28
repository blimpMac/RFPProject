import { useManilaDay } from '../features/holidays/useManilaDay';
import { useEffect, useState } from 'react';
import { useAuth } from '../components/AuthProvider';
import { HolidayCalendar } from '../features/holidays/HolidayCalendar';
import { get, post } from '../lib/api';
import type { Holiday, HolidayChange } from '../../shared/domain/custom-holidays';
type CalendarResponse = { holidays: Holiday[] };
export function HolidayPage() {
  const { roles } = useAuth();
  const today = useManilaDay();
  const [holidays, setHolidays] = useState<Holiday[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    get<CalendarResponse>('custom-holidays')
      .then((data) => {
        if (active) setHolidays(data.holidays);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Could not load holidays.');
      });
    return () => {
      active = false;
    };
  }, [attempt, today]);
  if (error)
    return (
      <div role="alert">
        {error}{' '}
        <button type="button" onClick={() => retry((n) => n + 1)}>
          Try again
        </button>
      </div>
    );
  if (!holidays) return <p role="status">Loading holiday calendar…</p>;
  const save = async (change: HolidayChange) => {
    const data = await post<CalendarResponse>('custom-holidays', change);
    setHolidays(data.holidays);
  };
  return <HolidayCalendar today={today} roles={roles} holidays={holidays} save={save} />;
}

import { useEffect, useState } from 'react';
import type { Holiday } from '../../../shared/domain/custom-holidays';
import { useManilaDay } from './useManilaDay';
import { HolidayNotice } from './HolidayNotice';

export function RequestHolidayNotice() {
  const today = useManilaDay();
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  useEffect(() => {
    let request: AbortController | undefined;
    const load = async () => {
      if (document.hidden) return;
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const response = await fetch('/api/holiday-notices', {
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!response.ok) return;
        const body = await response.json();
        if (!controller.signal.aborted && Array.isArray(body.holidays)) setHolidays(body.holidays);
      } catch {
        // Keep the built-in holiday list and allow normal form use while offline.
      }
    };
    void load();
    const timer = window.setInterval(load, 5 * 60_000);
    document.addEventListener('visibilitychange', load);
    window.addEventListener('pageshow', load);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
      window.removeEventListener('pageshow', load);
    };
  }, [today]);
  return <HolidayNotice today={today} holidays={holidays} />;
}

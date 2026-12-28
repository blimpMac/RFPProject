import { useEffect, useState } from 'react';
import { manilaDateKey } from '../../../shared/utils/philippine-holidays';
import { nextManilaMidnight } from '../../../shared/domain/holiday-notices';

export function useManilaDay() {
  const [today, setToday] = useState(() => manilaDateKey(Date.now()));
  useEffect(() => {
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      setToday(manilaDateKey(now));
      timer = window.setTimeout(update, Math.max(1, nextManilaMidnight(now) - now));
    };
    update();
    window.addEventListener('focus', update);
    window.addEventListener('pageshow', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', update);
      window.removeEventListener('pageshow', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return today;
}

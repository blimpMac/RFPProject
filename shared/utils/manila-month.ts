const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

export type ManilaMonthRange = {
  start: string;
  end: string;
};

/**
 * Returns UTC ISO boundaries for a calendar month in Asia/Manila.
 * The end is exclusive so every timestamp in the selected month is included.
 */
export function manilaMonthRange(year: number, month: number): ManilaMonthRange {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new RangeError('Year must be between 2000 and 2100.');
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError('Month must be between 1 and 12.');
  }

  return {
    start: new Date(Date.UTC(year, month - 1, 1) - MANILA_OFFSET_MS).toISOString(),
    end: new Date(Date.UTC(year, month, 1) - MANILA_OFFSET_MS).toISOString(),
  };
}

export function currentManilaMonthYear(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(now);
  return {
    year: Number(parts.find((part) => part.type === 'year')?.value),
    month: Number(parts.find((part) => part.type === 'month')?.value),
  };
}

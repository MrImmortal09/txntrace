import { formatCategoryName } from '../constants/categories';
import { parseStoredDate } from '../utils/format';

/** The parts of a spend the Home figures are worked out from. */
export interface Spend {
  id: string;
  amount: number;
  date: string;
  category: string | null;
}

export interface Range {
  startDate: Date;
  endDate: Date;
}

export interface Comparison {
  /** What the total is being held against: "November", "2025" or "the 30 days before". */
  label: string;
  /** Whether that is a calendar month or year, so "in" reads right before it. */
  dated: boolean;
  /** The same, short enough for a tag: "Nov" or "before". */
  short: string;
  /** All of that earlier period. */
  total: number;
  /** The same stretch of it as has gone by in this one. */
  byNow: number;
}

export interface SpendBucket {
  key: string;
  start: Date;
  value: number;
  count: number;
  future: boolean;
}

export interface CategoryTotal {
  category: string;
  total: number;
  count: number;
  share: number;
}

const DAY = 86400000;
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
// Rounded because a daylight-saving change makes one day 23 or 25 hours.
const daysBetween = (a: Date, b: Date) => Math.round((dayStart(b).getTime() - dayStart(a).getTime()) / DAY);

export const spendsIn = <T extends Spend>(spends: T[], { startDate, endDate }: Range): T[] => {
  const from = startDate.getTime();
  const to = endDate.getTime();
  return spends.filter(s => {
    const t = parseStoredDate(s.date)?.getTime();
    return t !== undefined && t >= from && t <= to;
  });
};

export const sumOf = (spends: Spend[]): number => spends.reduce((sum, s) => sum + (s.amount || 0), 0);

/** Days of the range that have started, so an average isn't diluted by days still to come. */
export const daysElapsed = ({ startDate, endDate }: Range, now: Date = new Date()): number => {
  const last = endDate < now ? endDate : now;
  return last < startDate ? 0 : daysBetween(startDate, last) + 1;
};

const isWholeMonth = ({ startDate, endDate }: Range) =>
  startDate.getDate() === 1 &&
  startDate.getFullYear() === endDate.getFullYear() &&
  startDate.getMonth() === endDate.getMonth() &&
  addDays(endDate, 1).getMonth() !== endDate.getMonth();

const isWholeYear = ({ startDate, endDate }: Range) =>
  startDate.getMonth() === 0 &&
  startDate.getDate() === 1 &&
  endDate.getFullYear() === startDate.getFullYear() &&
  endDate.getMonth() === 11 &&
  endDate.getDate() === 31;

/**
 * The period before this one: the previous calendar month for a month, the
 * previous year for a year, and otherwise the same number of days. Null when nothing was spent in it, since
 * "less than nothing" says nothing.
 */
export const compareWithPrevious = (spends: Spend[], range: Range, now: Date = new Date()): Comparison | null => {
  const { startDate } = range;
  const month = isWholeMonth(range);
  const year = isWholeYear(range);
  const length = daysBetween(startDate, range.endDate) + 1;
  const previousStart = month
    ? new Date(startDate.getFullYear(), startDate.getMonth() - 1, 1)
    : year
      ? new Date(startDate.getFullYear() - 1, 0, 1)
      : addDays(startDate, -length);
  const previousEnd = new Date(startDate.getTime() - 1);
  const total = sumOf(spendsIn(spends, { startDate: previousStart, endDate: previousEnd }));
  if (total <= 0) return null;

  const elapsed = daysElapsed(range, now);
  // A shorter month before this one runs out early; its whole total is then "by now".
  const cutoff = addDays(previousStart, elapsed);
  const byNowEnd = range.endDate < now || cutoff > previousEnd ? previousEnd : new Date(cutoff.getTime() - 1);
  return {
    label: month
      ? previousStart.toLocaleString('en-IN', {
          month: 'long',
          ...(previousStart.getFullYear() === now.getFullYear() ? null : { year: 'numeric' }),
        })
      : year
        ? String(previousStart.getFullYear())
        : `the ${length} days before`,
    dated: month || year,
    short: month
      ? previousStart.toLocaleString('en-IN', { month: 'short' })
      : year
        ? String(previousStart.getFullYear())
        : 'before',
    total,
    byNow: sumOf(spendsIn(spends, { startDate: previousStart, endDate: byNowEnd })),
  };
};

/** Biggest first. */
export const totalsByCategory = (spends: Spend[]): CategoryTotal[] => {
  const totals = new Map<string, { total: number; count: number }>();
  for (const spend of spends) {
    const category = formatCategoryName(spend.category);
    const entry = totals.get(category) || { total: 0, count: 0 };
    entry.total += spend.amount || 0;
    entry.count += 1;
    totals.set(category, entry);
  }
  const all = sumOf(spends);
  return [...totals.entries()]
    .map(([category, { total, count }]) => ({ category, total, count, share: all > 0 ? total / all : 0 }))
    .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));
};

export type BucketSize = 'day' | 'week' | 'month';

/**
 * Spending over time in as many columns as fit on a phone: days up to a
 * month or so, weeks up to about four months, then months. An open-ended
 * range is trimmed to where the spends are.
 */
export const spendOverTime = (
  spends: Spend[],
  range: Range,
  now: Date = new Date()
): { size: BucketSize; buckets: SpendBucket[] } => {
  const times = spends.map(s => parseStoredDate(s.date)).filter((d): d is Date => !!d);
  if (times.length === 0) return { size: 'day', buckets: [] };
  let first = dayStart(range.startDate);
  let last = dayStart(range.endDate);
  if (daysBetween(first, last) > 366) {
    first = dayStart(new Date(Math.min(...times.map(d => d.getTime()))));
    last = dayStart(new Date(Math.max(now.getTime(), ...times.map(d => d.getTime()))));
  }

  const span = daysBetween(first, last) + 1;
  const size: BucketSize = span <= 35 ? 'day' : span <= 126 ? 'week' : 'month';
  const starts: Date[] = [];
  let at = size === 'month' ? new Date(first.getFullYear(), first.getMonth(), 1) : first;
  while (at <= last) {
    starts.push(at);
    at = size === 'month' ? new Date(at.getFullYear(), at.getMonth() + 1, 1) : addDays(at, size === 'week' ? 7 : 1);
  }

  const buckets = starts.map(start => ({
    key: `${start.getFullYear()}-${start.getMonth() + 1}-${start.getDate()}`,
    start,
    value: 0,
    count: 0,
    future: start > now,
  }));
  for (const spend of spends) {
    const date = parseStoredDate(spend.date);
    if (!date) continue;
    const index =
      size === 'month'
        ? (date.getFullYear() - starts[0].getFullYear()) * 12 + date.getMonth() - starts[0].getMonth()
        : Math.floor(daysBetween(first, date) / (size === 'week' ? 7 : 1));
    const bucket = buckets[index];
    if (!bucket) continue;
    bucket.value += spend.amount || 0;
    bucket.count += 1;
  }
  return { size, buckets };
};

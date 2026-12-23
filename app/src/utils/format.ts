/** "₹1,23,456" when it's whole rupees, "₹349.50" when it isn't. */
export const formatMoney = (amount: number): string => {
  const value = Math.abs(amount || 0);
  const whole = Math.abs(value - Math.round(value)) < 0.005;
  return `₹${value.toLocaleString('en-IN', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })}`;
};

/** For headlines and tiles, where paise are noise. */
export const formatWhole = (amount: number): string =>
  `₹${Math.round(Math.abs(amount || 0)).toLocaleString('en-IN')}`;

/** A debit or credit with its sign. Uses a true minus, which lines up with +. */
export const formatSigned = (amount: number, type?: string | null): string =>
  `${type === 'credit' ? '+' : '−'}${formatMoney(amount)}`;

/** Stored dates are ISO or SQLite's "YYYY-MM-DD HH:MM:SS", which Hermes won't parse. */
export const parseStoredDate = (value?: string | null): Date | null => {
  if (!value) return null;
  const date = new Date(value.includes(' ') && !value.includes('T') ? value.replace(' ', 'T') : value);
  return isNaN(date.getTime()) ? null : date;
};

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** "Today", "Yesterday", or "12 Dec". */
export const formatDay = (date: Date, today: Date = new Date()): string => {
  if (sameDay(date, today)) return 'Today';
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (sameDay(date, yesterday)) return 'Yesterday';
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === today.getFullYear() ? null : { year: 'numeric' }),
  });
};

/** "Today · 9:15 am", falling back to whatever was stored. */
export const formatDayTime = (value?: string | null): string => {
  const date = parseStoredDate(value);
  if (!date) return value || '';
  return `${formatDay(date)} · ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
};

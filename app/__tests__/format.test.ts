import { formatDay, formatMoney, formatSigned, formatWhole, parseStoredDate } from '../src/utils/format';

test('money groups the Indian way and shows paise only when there are some', () => {
  expect(formatMoney(123456)).toBe('₹1,23,456');
  expect(formatMoney(349.5)).toBe('₹349.50');
  expect(formatWhole(349.5)).toBe('₹350');
  expect(formatMoney(NaN)).toBe('₹0');
});

test('signs follow the direction of the money', () => {
  expect(formatSigned(20, 'credit')).toBe('+₹20');
  expect(formatSigned(20, 'debit')).toBe('−₹20');
});

test('SQLite dates parse, and nonsense doesn’t', () => {
  expect(parseStoredDate('2026-12-24 09:15:00')).toEqual(new Date(2026, 11, 24, 9, 15));
  expect(parseStoredDate('soon')).toBeNull();
  expect(parseStoredDate(null)).toBeNull();
});

test('days near today go by name, across a month end too', () => {
  const today = new Date(2026, 11, 1, 8);
  expect(formatDay(new Date(2026, 11, 1, 23), today)).toBe('Today');
  expect(formatDay(new Date(2026, 10, 30, 1), today)).toBe('Yesterday');
  expect(formatDay(new Date(2026, 10, 12), today)).toBe('12 Nov');
  expect(formatDay(new Date(2025, 10, 12), today)).toBe('12 Nov 2025');
});

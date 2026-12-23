import { compareWithPrevious, daysElapsed, Spend, spendOverTime, spendsIn, totalsByCategory } from '../src/services/spendInsights';

const spend = (date: string, amount: number, category: string | null = 'Food'): Spend => ({
  id: `${date}-${amount}`,
  amount,
  date,
  category,
});
const month = (year: number, index: number) => ({
  startDate: new Date(year, index, 1),
  endDate: new Date(year, index + 1, 0, 23, 59, 59, 999),
});

describe('compareWithPrevious', () => {
  const now = new Date(2026, 11, 10, 12);

  test('holds a month in progress against the same days of the month before', () => {
    const spends = [
      spend('2026-11-05T10:00:00', 300),
      spend('2026-11-10T23:00:00', 200),
      spend('2026-11-11T01:00:00', 1000),
      spend('2026-12-02T10:00:00', 100),
    ];
    expect(compareWithPrevious(spends, month(2026, 11), now)).toEqual({
      label: 'November',
      dated: true,
      short: 'Nov',
      total: 1500,
      byNow: 500,
    });
  });

  test('uses all of the month before once the month is over', () => {
    const spends = [spend('2026-10-31T22:00:00', 700), spend('2026-11-02T10:00:00', 100)];
    expect(compareWithPrevious(spends, month(2026, 10), now)).toMatchObject({ label: 'October', total: 700, byNow: 700 });
  });

  test('names the year when it isn’t this one', () => {
    const spends = [spend('2025-12-20T10:00:00', 50)];
    expect(compareWithPrevious(spends, month(2026, 0), now)?.label).toBe('December 2025');
  });

  test('holds a year against the same stretch of the year before', () => {
    const range = { startDate: new Date(2026, 0, 1), endDate: new Date(2026, 11, 31, 23, 59, 59, 999) };
    const spends = [spend('2025-01-01T09:00:00', 10), spend('2025-12-25T09:00:00', 90)];
    expect(compareWithPrevious(spends, range, now)).toMatchObject({ label: '2025', short: '2025', total: 100, byNow: 10 });
  });

  test('says nothing when nothing was spent before', () => {
    expect(compareWithPrevious([spend('2026-12-02T10:00:00', 100)], month(2026, 11), now)).toBeNull();
  });

  test('holds any other range against as many days before it', () => {
    const range = { startDate: new Date(2026, 11, 4), endDate: new Date(2026, 11, 10, 23, 59, 59, 999) };
    const spends = [spend('2026-11-27T09:00:00', 40), spend('2026-11-26T09:00:00', 999)];
    expect(compareWithPrevious(spends, range, now)).toMatchObject({ label: 'the 7 days before', total: 40 });
  });
});

test('daysElapsed leaves out days still to come', () => {
  const now = new Date(2026, 11, 10, 12);
  expect(daysElapsed(month(2026, 11), now)).toBe(10);
  expect(daysElapsed(month(2026, 10), now)).toBe(30);
  expect(daysElapsed(month(2027, 0), now)).toBe(0);
});

test('spendsIn reads SQLite and ISO dates, and skips ones it can’t', () => {
  const spends = [spend('2026-12-01 00:00:00', 1), spend('2026-12-31T23:59:59', 2), spend('2027-01-01 00:00:00', 3), spend('soon', 4)];
  expect(spendsIn(spends, month(2026, 11)).map(s => s.amount)).toEqual([1, 2]);
});

test('totalsByCategory puts the biggest first and folds spellings together', () => {
  const totals = totalsByCategory([
    spend('2026-12-01', 100, 'food'),
    spend('2026-12-02', 50, 'Food'),
    spend('2026-12-03', 450, 'Bills'),
    spend('2026-12-04', 0, null),
  ]);
  expect(totals.map(t => [t.category, t.total, t.count, t.share])).toEqual([
    ['Bills', 450, 1, 0.75],
    ['Food', 150, 2, 0.25],
    ['Other', 0, 1, 0],
  ]);
});

describe('spendOverTime', () => {
  const now = new Date(2026, 11, 10, 12);

  test('a month goes day by day, with the days ahead marked', () => {
    const { size, buckets } = spendOverTime([spend('2026-12-03T10:00:00', 20), spend('2026-12-03T18:00:00', 5)], month(2026, 11), now);
    expect(size).toBe('day');
    expect(buckets).toHaveLength(31);
    expect(buckets[2]).toMatchObject({ value: 25, count: 2, future: false });
    expect(buckets[9].future).toBe(false);
    expect(buckets[10].future).toBe(true);
  });

  test('a year goes month by month', () => {
    const range = { startDate: new Date(2026, 0, 1), endDate: new Date(2026, 11, 31, 23, 59, 59) };
    const { size, buckets } = spendOverTime([spend('2026-03-15T10:00:00', 70)], range, now);
    expect(size).toBe('month');
    expect(buckets).toHaveLength(12);
    expect(buckets[2].value).toBe(70);
  });

  test('all time is trimmed to where the spends start', () => {
    const range = { startDate: new Date(1970, 0, 1), endDate: new Date(2099, 11, 31) };
    const { buckets } = spendOverTime([spend('2026-11-20T10:00:00', 70)], range, now);
    expect(buckets[0].start).toEqual(new Date(2026, 10, 20));
  });
});

import { db } from '../db/schema';
import type { TransactionKind } from '../parsers/sms/kinds';
import { isRefundCredit } from './rewards/engine';
import { looksUnknown, normalizeName } from './settlements';
import { parseStoredDate } from '../utils/format';

/** The two kinds the user can look through and correct. */
export type SortedKind = 'card_payment' | 'salary';

const rowsOf = (res: any): any[] => {
  const rows: any = res.rows;
  return rows?._array || rows || [];
};

// "Unknown ICICI Merchant" is a gap, not a payer: treating it as one would
// make every credit the app couldn't name a salary.
const payerKey = (merchant: string | null | undefined): string | null =>
  looksUnknown(merchant) ? null : normalizeName(merchant!);

/**
 * Everyone whose payments count as salary. Read off the payments already
 * marked rather than kept in a list of its own, so a backup carries it and
 * un-marking a payer's last one is all it takes to forget them.
 */
export const loadSalaryPayers = async (): Promise<Set<string>> => {
  const rows = rowsOf(await db.execute(`SELECT DISTINCT merchant_raw FROM transactions WHERE kind = 'salary'`));
  return new Set(rows.map(r => payerKey(r.merchant_raw)).filter((key): key is string => !!key));
};

export const isSalaryPayer = (payers: Set<string>, merchant: string | null): boolean => {
  const key = payerKey(merchant);
  return !!key && payers.has(key);
};

/** Stores what a transaction is. Knowing that is reviewing it, so it leaves the queue. */
export const setTransactionKind = async (id: string, kind: TransactionKind): Promise<void> => {
  await db.execute('UPDATE transactions SET kind = ?, reviewed = 1, needs_contact_match = 0, updated_at = ? WHERE id = ?', [
    kind,
    new Date().toISOString(),
    id,
  ]);
};

/**
 * The user says it's neither a bill payment nor salary. It goes to Review,
 * which it skipped before, and is never sorted on its own again.
 */
export const unsortTransaction = async (id: string): Promise<void> => {
  await db.execute(`UPDATE transactions SET kind = 'plain', reviewed = 0, updated_at = ? WHERE id = ?`, [
    new Date().toISOString(),
    id,
  ]);
};

// Money already counted against a friend's balance is spoken for.
const NOT_FROM_A_FRIEND = `id NOT IN (SELECT transaction_id FROM settlements WHERE transaction_id IS NOT NULL)`;

/** Earlier credits from this payer that nobody has said anything about yet. */
const othersFrom = async (merchant: string | null, exceptId?: string): Promise<string[]> => {
  const key = payerKey(merchant);
  if (!key) return [];
  const rows = rowsOf(
    await db.execute(
      `SELECT id, merchant_raw FROM transactions WHERE type = 'credit' AND kind IS NULL AND ${NOT_FROM_A_FRIEND}`
    )
  );
  return rows.filter(r => r.id !== exceptId && payerKey(r.merchant_raw) === key).map(r => r.id);
};

/**
 * Marks a payment as salary, with every other one from the same payer. Later
 * ones follow by themselves (see loadSalaryPayers). Returns the ids marked.
 */
export const markAsSalary = async (txn: { id: string; merchant_raw: string | null }): Promise<string[]> => {
  const ids = [txn.id, ...(await othersFrom(txn.merchant_raw, txn.id))];
  for (const id of ids) await setTransactionKind(id, 'salary');
  return ids;
};

export const loadTransactionsOfKind = async (kind: SortedKind): Promise<any[]> =>
  rowsOf(await db.execute('SELECT * FROM transactions WHERE kind = ? ORDER BY date DESC', [kind]));

export interface Payer {
  name: string;
  total: number;
  count: number;
  latest: string;
  /** Any one of their payments, for markAsSalary. */
  id: string;
}

const NOT_PAY = /\b(?:credit\s+card|interest|int\.\s*pd)\b/i;

/**
 * Who has sent money that isn't sorted yet, biggest first, to pick an employer
 * from. Friends, refunds, cashback and interest are left out.
 */
export const loadPayers = async (): Promise<Payer[]> => {
  const rows = rowsOf(
    await db.execute(
      `SELECT id, merchant_raw, amount, date, sms_body FROM transactions
       WHERE type = 'credit' AND kind IS NULL AND card_id IS NULL AND source = 'sms' AND ${NOT_FROM_A_FRIEND}
       ORDER BY date DESC`
    )
  );
  const payers = new Map<string, Payer>();
  for (const row of rows) {
    const key = payerKey(row.merchant_raw);
    if (!key || isRefundCredit(row) || NOT_PAY.test(row.sms_body || '')) continue;
    const payer = payers.get(key);
    if (payer) {
      payer.total += row.amount || 0;
      payer.count += 1;
    } else {
      payers.set(key, { id: row.id, name: row.merchant_raw, total: row.amount || 0, count: 1, latest: row.date });
    }
  }
  return [...payers.values()].sort((a, b) => b.total - a.total);
};

interface Dated {
  type: string;
  amount: number;
  date: string;
}

export interface Month<T> {
  key: string;
  title: string;
  total: number;
  /** Newest first, as they came. */
  rows: T[];
}

/**
 * A card bill shows up twice, once from the bank account and once from the
 * card, so only what left the bank is added up. The card's side stands in
 * when the bank's messages never came.
 */
export const totalOfKind = (kind: SortedKind, rows: Dated[]): number => {
  const sum = (list: Dated[]) => list.reduce((total, r) => total + (r.amount || 0), 0);
  if (kind === 'salary') return sum(rows);
  return sum(rows.filter(r => r.type === 'debit')) || sum(rows);
};

export const byMonth = <T extends Dated>(kind: SortedKind, rows: T[]): Month<T>[] => {
  const months = new Map<string, Month<T>>();
  for (const row of rows) {
    const date = parseStoredDate(row.date);
    if (!date) continue;
    const key = `${date.getFullYear()}-${date.getMonth()}`;
    const month = months.get(key);
    if (month) month.rows.push(row);
    else months.set(key, { key, title: date.toLocaleString('en-IN', { month: 'long', year: 'numeric' }), total: 0, rows: [row] });
  }
  return [...months.values()].map(m => ({ ...m, total: totalOfKind(kind, m.rows) }));
};

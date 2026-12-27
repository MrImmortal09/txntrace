// Runs the real SQL against a real SQLite (Node's own): marking a bill paid
// shares its row with the statement amount, so what matters is what's stored.
jest.mock('@op-engineering/op-sqlite', () => {
  const { DatabaseSync } = (globalThis as any).process.getBuiltinModule('node:sqlite');
  return {
    open: () => {
      const sqlite = new DatabaseSync(':memory:');
      return {
        execute: async (sql: string, params: any[] = []) => {
          const statement = sqlite.prepare(sql);
          if (/^\s*(SELECT|WITH)/i.test(sql)) return { rows: statement.all(...params).map((r: any) => ({ ...r })), rowsAffected: 0 };
          const { changes } = statement.run(...params);
          return { rows: [], rowsAffected: Number(changes) };
        },
      };
    },
  };
});
jest.mock('react-native-contacts', () => ({ checkPermission: jest.fn(async () => 'denied'), getAll: jest.fn(async () => []) }));
jest.mock('shared-sms-store', () => ({ readNewMessages: jest.fn(async () => []) }));

import { Alert } from 'react-native';
import { confirmPaid } from '../src/components/confirmPaid';
import { db, setupDatabase } from '../src/db/schema';
import { processSMSBatch } from '../src/parsers/sms';
import { getCardOverview, getCreditCard, setStatementAmount, setStatementPaid } from '../src/services/creditCards';

const STATEMENT = '2026-11-15';
const all = async (sql: string) => (await db.execute(sql)).rows as any[];
const overview = async (id = 'c1') => (await getCardOverview((await getCreditCard(id))!))!;

const addCard = (id: string, last4: string) =>
  db.execute('INSERT INTO cards (id, name, bank, last4, is_credit_card, statement_day, due_day) VALUES (?, ?, ?, ?, 1, 15, 5)', [
    id,
    `Card ${id}`,
    'ICICI Bank',
    last4,
  ]);
const spend = (id: string, card: string, amount: number, date: string) =>
  db.execute(
    `INSERT INTO transactions (id, bank, amount, type, merchant_raw, date, source, reviewed, card_id)
     VALUES (?, 'ICICI Bank', ?, 'debit', 'Test Shop', ?, 'sms', 1, ?)`,
    [id, amount, date, card]
  );

beforeAll(async () => setupDatabase());
beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 10, 25, 12), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  for (const table of ['transactions', 'sms_log', 'cards', 'card_statements', 'app_settings']) await db.execute(`DELETE FROM ${table}`);
  await addCard('c1', '1234');
  await addCard('c2', '5678');
  await spend('t1', 'c1', 4500, '2026-11-01T06:00:00.000Z');
  await spend('t2', 'c2', 800, '2026-11-02T06:00:00.000Z');
});
afterEach(() => jest.useRealTimers());

it('clears the bill it was marked on, and no other card’s', async () => {
  expect(await overview()).toMatchObject({ toPay: 4500, markedPaidAt: null });
  await setStatementPaid('c1', STATEMENT, true);
  expect(await overview()).toMatchObject({ toPay: 0, billed: 4500, billedIsManual: false, paidSinceStatement: 0 });
  expect((await overview()).markedPaidAt).toBeTruthy();
  expect((await overview('c2')).toPay).toBe(800);
});

it('can be undone, leaving nothing behind', async () => {
  await setStatementPaid('c1', STATEMENT, true);
  await setStatementPaid('c1', STATEMENT, false);
  expect(await overview()).toMatchObject({ toPay: 4500, markedPaidAt: null });
  expect(await all('SELECT * FROM card_statements')).toEqual([]);
});

it('keeps the entered statement amount when marked or undone, and stays paid when that’s cleared', async () => {
  await setStatementAmount('c1', STATEMENT, 4750);
  await setStatementPaid('c1', STATEMENT, true);
  expect(await overview()).toMatchObject({ toPay: 0, billed: 4750, billedIsManual: true });
  await setStatementPaid('c1', STATEMENT, false);
  expect(await overview()).toMatchObject({ toPay: 4750, billedIsManual: true });

  await setStatementPaid('c1', STATEMENT, true);
  await setStatementAmount('c1', STATEMENT, null);
  expect(await overview()).toMatchObject({ toPay: 0, billed: 4500, billedIsManual: false });
});

it('counts the payment once when the bank’s message comes after it was marked', async () => {
  await setStatementPaid('c1', STATEMENT, true);
  await processSMSBatch([
    {
      sender: 'AX-ICICIT-S',
      body: 'Payment of Rs 4,500.00 has been received on your ICICI Bank Credit Card XX1234 through Bharat Bill Payment System on 26-NOV-26.',
      receivedAt: '2026-11-25T06:00:00.000Z',
    } as any,
  ]);
  // The message now covers the bill, so there's no mark left to undo.
  expect(await overview()).toMatchObject({ toPay: 0, paidSinceStatement: 4500, markedPaidAt: null });
});

it('doesn’t carry over to the next statement', async () => {
  await setStatementPaid('c1', STATEMENT, true);
  await spend('t3', 'c1', 900, '2026-11-20T06:00:00.000Z');
  expect((await overview()).toPay).toBe(0);
  jest.setSystemTime(new Date(2026, 11, 20, 12));
  expect(await overview()).toMatchObject({ toPay: 900, markedPaidAt: null });
});

it('asks before marking, and does nothing on cancel', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const done = jest.fn();
  confirmPaid((await getCreditCard('c1'))!, await overview(), done);
  const [title, message, buttons] = alert.mock.calls[0] as any;
  expect(title).toBe('Is Card c1’s bill paid?');
  expect(message).toContain('4,500');
  expect(buttons[0]).toEqual({ text: 'Cancel', style: 'cancel' });
  expect((await overview()).toPay).toBe(4500);

  await buttons[1].onPress();
  expect(done).toHaveBeenCalled();
  expect((await overview()).toPay).toBe(0);
});

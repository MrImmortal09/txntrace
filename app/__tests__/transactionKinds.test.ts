// Runs the real SQL against a real SQLite (Node's own), because what matters
// here is which stored rows change and which are left alone.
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

import { db, setupDatabase } from '../src/db/schema';
import { ingestManualSMS, processSMSBatch, readSms } from '../src/parsers/sms';
import { detectKind, isNotATransaction } from '../src/parsers/sms/kinds';
import { cardPaidInto } from '../src/services/cardMatching';
import { rematchCardTransactions } from '../src/services/creditCards';
import { reparseStoredMessages, rereadAfterUpdate } from '../src/services/reparseMessages';
import { matchNameToContact } from '../src/services/settlements';
import { syncFromServer } from '../src/services/webSync';
import { byMonth, loadPayers, loadTransactionsOfKind, markAsSalary, unsortTransaction } from '../src/services/transactionKinds';

const DATE = '2026-11-20T12:00:00.000Z';
const read = (body: string, sender = '') => readSms(sender, body, DATE);
const all = async (sql: string, params: any[] = []) => (await db.execute(sql, params)).rows as any[];
const one = async (id: string) => (await all('SELECT * FROM transactions WHERE id = ?', [id]))[0];
const inReview = async () => (await all('SELECT id FROM transactions WHERE reviewed = 0')).map(r => r.id);

const TABLES = ['transactions', 'sms_log', 'cards', 'splits', 'settlements', 'contact_aliases', 'app_settings'];
beforeAll(async () => setupDatabase());
beforeEach(async () => {
  for (const table of TABLES) await db.execute(`DELETE FROM ${table}`);
});

const store = (row: Record<string, any>) => {
  const full = { source: 'sms', bank: 'ICICI Bank', type: 'debit', amount: 100, date: DATE, reviewed: 0, sender: '', ...row };
  const keys = Object.keys(full);
  return db.execute(`INSERT INTO transactions (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, Object.values(full));
};
const addCard = (id: string, bank: string, last4: string) =>
  db.execute('INSERT INTO cards (id, name, bank, last4, is_credit_card) VALUES (?, ?, ?, ?, 1)', [id, id, bank, last4]);

const SBI_GOT_PAID =
  'We have received payment of Rs.4,500.00 via BBPS & the same has been credited to your SBI Credit Card. Your available limit is Rs.95,500.00.';
const PAID_CRED =
  'ICICI Bank Acct XX123 debited for Rs 4500.00 on 07-Oct-26; CRED Club credited. UPI:111122223333. Call 18002662 for dispute. SMS BLOCK 123 to 9215676766.';
const PAID_FRIEND = PAID_CRED.replace('CRED Club', 'RAVI TESTER').replace('111122223333', '444455556666');
const PAY_IMPS =
  'ICICI Bank Account XX123 is credited with Rs 50,000.00 on 30-Sep-26 by Account linked to mobile number XXXXX12345. IMPS Ref. no. 777788889999.';
const PAY_NEFT =
  'ICICI Bank Account XX123 credited:Rs. 60,000.00 on 20-Nov-26. Info NEFT-ABCDH26324000000-ACME CORP. Available Balance is Rs. 61,000.00.';

describe('telling card bill payments apart', () => {
  it.each([
    ['SBI Card, no digits', SBI_GOT_PAID],
    ['HDFC', 'HDFC Bank Cardmember, Online Payment of Rs.4500 vide Ref# 1A2B was credited to your card ending 1234 On 12/SEP/2026_value Date 12/SEP/2026'],
    ['ICICI', 'Payment of Rs 4,500.00 has been received on your ICICI Bank Credit Card XX1234 through Bharat Bill Payment System on 04-OCT-26.'],
    ['Axis', 'Payment of INR 4500 has been received towards your Axis Bank Credit Card XX1234 on 02-10-26.'],
  ])('the card saying it got paid isn’t money in: %s', (_, body) => {
    expect(read(body)).toMatchObject({ type: 'credit', amount: 4500, kind: 'card_payment', merchant: 'Card bill payment' });
  });

  it.each([
    ['CRED', PAID_CRED],
    ['a payee that names the card', PAID_CRED.replace('CRED Club', 'SBI Cards and Pay')],
    ['an auto-debit', 'Rs 4,500.00 debited from HDFC Bank A/c XX123 on 07-Oct-26 towards your HDFC Bank Credit Card XX1234.'],
  ])('the bank account paying it is a bill payment: %s', (_, body) => {
    expect(read(body)).toMatchObject({ type: 'debit', amount: 4500, kind: 'card_payment' });
  });

  it.each([
    ['a card spend', 'Rs.500.00 spent on your SBI Credit Card ending 1234 at ZOMATO on 07/10/26. Trxn. not done by you? Report at x'],
    ['a card spend at CRED', 'ICICI Bank Credit Card XX1234 debited for INR 60.00 on 01-Dec-26 for UPI-123456789012-CRED. To dispute call 18002662/SMS BLOCK 1234 to 9215676766'],
    ['a subscription on a card', 'Transaction of Rs.199.00 at SOMEAPP against E-mandate (SiHub ID - Ab1) registered by you at merchant has been debited to your SBI Credit Card ending 1234 on 20-09-26.'],
    ['a refund to a card', 'SOME SHOP COM refund of Rs 400.00 credited to ICICI Bank Credit Card XX1234 on 08-OCT-26. Revised total due Rs 500.00, minimum due Rs 50.00'],
    ['cashback on a card', "It's Cashback Time! Happy to share that Rs. 200 has been credited to your CASHBACK SBI Card account for the month of Oct'26 - SBI Card."],
    ['paying a person', PAID_FRIEND],
    ['a person paying you', 'ICICI Bank Savings Account XX123 is credited with Rs 300.00 on 23-Dec-26 at 10:00:00 for payment received from Asha Tester via UPI App. UPI Ref. No.: 123456789012.'],
    ['a merchant whose name starts with cred', PAID_CRED.replace('CRED Club', 'CREDENCE STORES')],
  ])('%s is not', (_, body) => {
    expect(read(body)).not.toBeNull();
    expect(read(body)!.kind).toBeNull();
  });

  it('a payment that failed and came back is not', () => {
    const body = 'Your payment of Rs 500 has failed and Rs 500 has been credited to your ICICI Bank Credit Card XX1234.';
    expect(detectKind(body, { type: 'credit', merchant: null })).toBeNull();
  });
});

describe('names the banks give', () => {
  it.each([
    ['ICICI Bank Credit Card XX1234 debited for INR 60.00 on 01-Dec-26 for UPI-123456789012-R.K.ELEC. To dispute call 18002662', 'R.K.ELEC'],
    ['INR 399.00 spent using ICICI Bank Card XX1234 on 17-Dec-26 on AMAZON PAY IN G. Avl Limit: INR 2,17,660.74. If not you, call 1800', 'AMAZON PAY IN G'],
    ['Rs 1,000.00 spent on ICICI Bank Card XX1234 on 12-Sep-26 at SOME SHOP. Avl Lmt: Rs 1,75,588.18. To dispute, call 18. To convert this txn to EMI give a missed call on 18', 'SOME SHOP'],
    ['ICICI Bank Savings Account XX123 is debited for Rs 500.00 on 24-Dec-26 at 10:01:08 for payment to Indian Railways from UPI App. UPI Ref. No.: 123456789012.', 'Indian Railways'],
    ['ICICI Bank Savings Account XX123 is credited with Rs 300.00 on 23-Dec-26 at 10:00:00 for payment received from Asha Tester via UPI App. UPI Ref. No.: 123456789012.', 'Asha Tester'],
    ['Rs 1.00 successfully debited from ICICI Bank XX123 on 14-Nov-26 towards SPOTIFY INDIA P via UPI AutoPay mandate . RRN: 123456789012', 'SPOTIFY INDIA P'],
    ['ICICI Bank Acc XX123 debited Rs. 500.00 on 16-Nov-26 NFS*CASH WDL*. Avb Bal Rs. 21,596.28. To dispute Call 18', 'Cash withdrawal'],
    ['ICICI Bank Acct XX123 debited with Rs 1,000.00 on 20-Nov-26 & Acct XX456 credited.IMPS:123456789012. Call 18', 'Account ••456'],
    [PAY_NEFT, 'ACME CORP'],
    [PAY_IMPS, 'Mobile ••12345'],
    ['Spent INR 120 using Axis Bank Credit Card no. XX1234 on 18-12-26 18:10:40 IST at DISTRICT DI. Avl limit: INR 61214.32. Not you?', 'DISTRICT DI'],
    ['Spent INR 1875 Axis Bank Card no. XX1234 07-10-26 21:38:56 IST MAHARAJA RE Avl Limit: INR 82194.8 Not you?', 'MAHARAJA RE'],
    ['A/C XXXXXXXX1234 debited by Rs 82.00 towards someone@axl. RRN:123456789012. Avl Bal:546.26. Not you? Call 18 - IndusInd bank', 'someone@axl'],
  ])('%s', (body, merchant) => {
    expect(read(body)!.merchant).toBe(merchant);
  });

  it('doesn’t file a message from a bank it doesn’t know under HDFC', () => {
    expect(read('INR 18.00 credited to A/c XXX123 on 28/09/2026 towards Interest. Total Avail. Bal. INR 1,843.05. -Canara Bank')).toMatchObject({
      bank: 'Canara Bank',
      merchant: 'Interest',
    });
  });
});

describe('messages that aren’t money moving', () => {
  it.each([
    'Rs.3000.00 credited to your RWallet Account on Sep 30 2026 7:56AM .Now the Available Balance is Rs.3095.84. IR-CRIS',
    'Rs.890.85 debited from your RWallet Account on Sep 24 2026 12:20PM . Available Balance Rs.95.84. Indian Railway',
    'Dear Asha, Thanks for buying Subway Instant Gift Voucher. Voucher Code: SBG123 Voucher Value: INR 250.00 Expiry Date: 01 Jun 2027 No physical voucher would be sent',
    'Hi, Your EazyDiner account has been credited with up to Rs.300 off Pay your restaurant bill on the app',
    'CREDITED: Rs.1000 * in your Titan Power Cash wallet. https://example.com',
    'Dear Member, Your cash back of Rs.500 credited to your account(1234567890). Pls click withdraw: example.com',
  ])('%s', body => {
    expect(isNotATransaction(body)).toBe(true);
    expect(read(body)).toBeNull();
  });

  it('still counts the bank’s own message for loading the railway wallet', () => {
    expect(read(PAID_CRED.replace('CRED Club', 'Indian Railways'))).toMatchObject({ type: 'debit', merchant: 'Indian Railways', kind: null });
  });

  it('still counts buying a voucher', () => {
    expect(read('Rs 500.00 spent on ICICI Bank Card XX1234 on 12-Sep-26 at GYFTR VOUCHER CODE. Avl Lmt: Rs 1,75,588.18.')).not.toBeNull();
  });
});

describe('new messages', () => {
  const arrive = (...bodies: string[]) =>
    processSMSBatch(bodies.map((body, i) => ({ id: `m${i}`, sender: '', body, receivedAt: DATE })));

  it('keeps both sides of a bill payment out of Review, and leaves the rest in', async () => {
    await arrive(SBI_GOT_PAID, PAID_CRED, PAID_FRIEND);
    expect(await inReview()).toEqual(['sms_ref_444455556666']);
    expect((await loadTransactionsOfKind('card_payment')).map(t => t.type).sort()).toEqual(['credit', 'debit']);
  });

  it('pays off the card only from the card’s side of it', async () => {
    await addCard('sbi', 'SBI', '9999');
    await addCard('icici', 'ICICI', '4123');
    await arrive(SBI_GOT_PAID, PAID_CRED);
    const rows = await loadTransactionsOfKind('card_payment');
    expect(rows.find(t => t.type === 'credit').card_id).toBe('sbi');
    // "Acct XX123" ends like the ICICI card, but this is the bank account.
    expect(rows.find(t => t.type === 'debit').card_id).toBeNull();
    await rematchCardTransactions();
    expect((await one('sms_ref_111122223333')).card_id).toBeNull();
  });

  it('files later payments from a marked payer as salary, and not other people’s', async () => {
    await arrive(PAY_IMPS);
    const [first] = await all('SELECT * FROM transactions');
    expect(first.reviewed).toBe(0);
    await markAsSalary(first);
    const next = PAY_IMPS.replace('30-Sep-26', '29-Oct-26');
    await arrive(next, next.replace('XXXXX12345', 'XXXXX99999'));
    expect(await loadTransactionsOfKind('salary')).toHaveLength(2);
    expect((await all('SELECT merchant_raw FROM transactions WHERE reviewed = 0')).map(r => r.merchant_raw)).toEqual([
      'Mobile ••99999',
    ]);
  });

  it('knows salary by the word, but not from “salary account”', async () => {
    await arrive(PAY_NEFT.replace('ACME CORP', 'ACME SALARY NOV'), PAY_IMPS.replace('ICICI Bank Account', 'ICICI Bank Salary Account'));
    expect((await loadTransactionsOfKind('salary')).map(t => t.amount)).toEqual([60000]);
  });

  it('says so when a pasted message was sorted', async () => {
    expect((await ingestManualSMS({ body: PAID_CRED })).transaction).toMatchObject({ kind: 'card_payment' });
    expect((await ingestManualSMS({ body: PAID_FRIEND })).transaction!.kind).toBeNull();
    expect(await inReview()).toEqual(['sms_ref_444455556666']);
  });
});

describe('salary', () => {
  it('marks the payer’s other payments, but not a friend’s or a corrected one', async () => {
    await store({ id: 'a', type: 'credit', merchant_raw: 'ACME CORP', reviewed: 1, sms_body: 'x' });
    await store({ id: 'b', type: 'credit', merchant_raw: 'Acme  Corp', sms_body: 'x' });
    await store({ id: 'settled', type: 'credit', merchant_raw: 'ACME CORP', sms_body: 'x' });
    await db.execute(`INSERT INTO settlements (id, transaction_id) VALUES ('s', 'settled')`);
    await store({ id: 'said-no', type: 'credit', merchant_raw: 'ACME CORP', kind: 'plain', sms_body: 'x' });
    await store({ id: 'other', type: 'credit', merchant_raw: 'SOMEONE', sms_body: 'x' });
    expect((await markAsSalary({ id: 'a', merchant_raw: 'ACME CORP' })).sort()).toEqual(['a', 'b']);
  });

  it('marks only the one when the message doesn’t say who paid', async () => {
    await store({ id: 'a', type: 'credit', merchant_raw: 'Unknown ICICI Merchant', sms_body: 'x' });
    await store({ id: 'b', type: 'credit', merchant_raw: 'Unknown ICICI Merchant', sms_body: 'x' });
    expect(await markAsSalary({ id: 'a', merchant_raw: 'Unknown ICICI Merchant' })).toEqual(['a']);
  });

  it('goes back to Review when un-marked, and stays un-marked', async () => {
    await store({ id: 'a', type: 'credit', merchant_raw: 'ACME CORP', sms_body: PAY_NEFT });
    await store({ id: 'b', type: 'credit', merchant_raw: 'ACME CORP', sms_body: PAY_NEFT });
    await markAsSalary({ id: 'a', merchant_raw: 'ACME CORP' });
    await unsortTransaction('b');
    await reparseStoredMessages();
    expect(await inReview()).toEqual(['b']);
  });

  it('offers payers biggest first, without refunds, interest or friends', async () => {
    await store({ id: 'a', type: 'credit', merchant_raw: 'SMALL CO', amount: 10, sms_body: 'x' });
    await store({ id: 'b', type: 'credit', merchant_raw: 'BIG CO', amount: 900, sms_body: 'x' });
    await store({ id: 'c', type: 'credit', merchant_raw: 'BIG CO', amount: 900, sms_body: 'x' });
    await store({ id: 'd', type: 'credit', merchant_raw: 'SHOP', amount: 5000, sms_body: 'refund of Rs 5000 to your Credit Card' });
    await store({ id: 'e', type: 'credit', merchant_raw: 'FRIEND', amount: 7000, sms_body: 'x' });
    await db.execute(`INSERT INTO settlements (id, transaction_id) VALUES ('s', 'e')`);
    expect((await loadPayers()).map(p => [p.name, p.total, p.count])).toEqual([['BIG CO', 1800, 2], ['SMALL CO', 10, 1]]);
  });
});

describe('messages stored before the update', () => {
  it('sorts them once, and corrects their names', async () => {
    await store({ id: 'cred', merchant_raw: 'CRED Club', sms_body: PAID_CRED });
    await store({ id: 'sbi', type: 'credit', bank: 'SBI', merchant_raw: 'Unknown SBI Merchant', sms_body: SBI_GOT_PAID });
    await store({
      id: 'due',
      reviewed: 1,
      merchant_raw: 'Unknown ICICI Merchant',
      sms_body:
        'Total Amount of INR 4,500.00 is due on ICICI Bank Credit Card XX1234. Amount will be debited from Savings Account XX123 on 10-Nov-26. Please ignore if paid.',
    });
    await store({ id: 'pay', type: 'credit', reviewed: 1, merchant_raw: 'Unknown ICICI Merchant', sms_body: PAY_NEFT });
    await rereadAfterUpdate();
    expect((await one('cred')).kind).toBe('card_payment');
    expect(await one('sbi')).toMatchObject({ kind: 'card_payment', merchant_raw: 'Card bill payment', reviewed: 1 });
    expect((await one('due')).kind).toBe('ignored');
    expect(await one('pay')).toMatchObject({ kind: null, merchant_raw: 'ACME CORP' });
    expect(await inReview()).toEqual([]);

    await unsortTransaction('cred');
    await rereadAfterUpdate();
    expect(await inReview()).toEqual(['cred']);
  });

  it('doesn’t give money already called mine to a friend whose name it can now read', async () => {
    const body = (ref: string) =>
      `ICICI Bank Savings Account XX123 is credited with Rs 300.00 on 23-Dec-26 at 10:00:00 for payment received from Asha Tester via UPI App. UPI Ref. No.: ${ref}.`;
    await matchNameToContact('Asha Tester', 'c1', 'Asha');
    await store({ id: 'mine', type: 'credit', reviewed: 1, merchant_raw: 'Asha Tester via', sms_body: body('123456789012') });
    await store({ id: 'waiting', type: 'credit', reviewed: 0, merchant_raw: 'Asha Tester via', sms_body: body('123456789013') });
    expect(await reparseStoredMessages()).toMatchObject({ updated: 2, matched: 1 });
    expect((await all('SELECT transaction_id FROM settlements')).map(s => s.transaction_id)).toEqual(['waiting']);
  });

  it('keeps a name and bank it already has when it can’t find one in the message', async () => {
    const body = 'Rs 900.00 debited from A/c XX9 on 6-Nov-26 to City Metro. UPI:121212121212';
    await store({ id: 'named', bank: 'Test Bank', merchant_raw: 'City Metro', sms_body: body });
    await store({ id: 'nameless', bank: 'HDFC Bank', merchant_raw: 'Unknown HDFC Merchant', sms_body: body });
    await reparseStoredMessages();
    expect(await one('named')).toMatchObject({ bank: 'Test Bank', merchant_raw: 'City Metro' });
    expect(await one('nameless')).toMatchObject({ bank: null, merchant_raw: 'Unknown merchant' });
  });

  it('leaves alone what was split with a friend', async () => {
    await store({ id: 'cred', reviewed: 1, merchant_raw: 'CRED Club', sms_body: PAID_CRED });
    await db.execute(`INSERT INTO splits (id, transaction_id, contact_id, amount_owed) VALUES ('s', 'cred', 'c', 50)`);
    await reparseStoredMessages();
    expect((await one('cred')).kind).toBeNull();
  });
});

describe('cardPaidInto', () => {
  const card = (id: string, bank: string, last4: string) => ({ id, bank, last4, is_credit_card: 1 }) as any;
  it('goes by the digits when the message has them', () => {
    const cards = [card('a', 'HDFC', '1111'), card('b', 'HDFC', '2222')];
    expect(cardPaidInto(cards, 'HDFC Bank', 'was credited to your card ending 2222 On 12/SEP/2026')?.id).toBe('b');
    expect(cardPaidInto(cards, 'HDFC Bank', 'was credited to your card ending 3333 On 12/SEP/2026')).toBeNull();
  });
  it('doesn’t guess between two cards from one bank', () => {
    expect(cardPaidInto([card('a', 'SBI', '1111')], 'SBI', SBI_GOT_PAID)?.id).toBe('a');
    expect(cardPaidInto([card('a', 'SBI', '1111'), card('b', 'SBI', '2222')], 'SBI', SBI_GOT_PAID)).toBeNull();
  });
});

it('adds a bill up once, though both the bank and the card report it', () => {
  const row = (type: string, amount: number, date: string) => ({ id: `${type}${date}`, type, amount, date }) as any;
  const months = byMonth('card_payment', [
    row('credit', 500, '2026-11-05T12:00:00.000Z'),
    row('debit', 500, '2026-11-04T12:00:00.000Z'),
    row('credit', 80, '2026-10-04T12:00:00.000Z'),
  ]);
  expect(months.map(m => m.total)).toEqual([500, 80]);
});

describe('syncing', () => {
  const serverHas = (transactions: any[]) => {
    (globalThis as any).fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ transactions }) }));
    return db.execute(`INSERT OR REPLACE INTO app_settings (key, value) VALUES ('web_sync_auth_token', 't')`);
  };
  const row = { id: 'a', type: 'debit', amount: 100, date: DATE, source: 'sms', created_at: DATE, updated_at: '2027-01-01T00:00:00.000Z' };

  it('a restore brings the kind back', async () => {
    await serverHas([{ ...row, reviewed: 1, kind: 'salary' }]);
    await syncFromServer(true);
    expect(await one('a')).toMatchObject({ kind: 'salary', reviewed: 1 });
  });

  it('an older copy edited on the web doesn’t put a bill payment back in Review', async () => {
    await store({ id: 'a', kind: 'card_payment', reviewed: 1 });
    await store({ id: 'b', reviewed: 1 });
    await serverHas([
      { ...row, note: 'from the web', reviewed: 0, kind: null },
      { ...row, id: 'b', reviewed: 0, kind: null },
    ]);
    await syncFromServer();
    expect(await one('a')).toMatchObject({ note: 'from the web', kind: 'card_payment', reviewed: 1 });
    expect((await one('b')).reviewed).toBe(0);
  });
});

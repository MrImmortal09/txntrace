import { db } from '../db/schema';
import { readSms } from '../parsers/sms';
import { isDueReminder, isNotATransaction, TransactionKind } from '../parsers/sms/kinds';
import { getSetting, setSetting } from './appSettings';
import { cardPaidInto, Card } from './cardMatching';
import { findAliasForName, applySettlement, looksLikePersonName, looksUnknown } from './settlements';
import { getExchangeRates, priceInRupees } from './exchangeRates';
import { isSalaryPayer, loadSalaryPayers } from './transactionKinds';

interface StoredSmsTxn {
  id: string;
  sender: string | null;
  sms_body: string | null;
  bank: string | null;
  merchant_raw: string | null;
  type: string;
  amount: number;
  reviewed: number;
  needs_contact_match: number;
  card_id: string | null;
  original_currency: string | null;
}

/**
 * Re-derives bank/merchant for every SMS-origin transaction from its saved
 * raw sender+body, using whatever the parser logic can do *now* rather than
 * whatever it could do when the message first arrived. A sender or parser
 * fix (e.g. a Shortcuts automation that used to ship an empty sender,
 * misrouting messages through the wrong bank's parser) only affects
 * newly-ingested messages — a transaction already stored with a wrong
 * bank/merchant stays wrong forever otherwise, since nothing else ever
 * looks at it again.
 *
 * Also re-runs the same friend-matching a fresh credit would get: a
 * corrected name might now read as a person's (or stop reading as one), or
 * match an alias that didn't exist yet at ingestion time. Only for a credit
 * still in Review, though: one the user has called theirs stays theirs, even
 * if its corrected name turns out to be a friend's.
 *
 * Ends by sorting out bill payments and salary (see sortStoredMessages).
 */
const rowsOf = (res: any): any[] => {
  const rows: any = res.rows;
  return rows?._array || rows || [];
};

export const reparseStoredMessages = async (): Promise<{ updated: number; matched: number; sorted: number }> => {
  const res = await db.execute(
    `SELECT id, sender, sms_body, bank, merchant_raw, type, amount, reviewed, needs_contact_match, card_id, original_currency
     FROM transactions WHERE source = 'sms' AND sms_body IS NOT NULL AND sms_body != ''`
  );
  const rows: any = res.rows;
  const arr: StoredSmsTxn[] = rows?._array || rows || [];

  let updated = 0;
  let matched = 0;
  const now = () => new Date().toISOString();
  // Loaded only if a stored message turns out to be a foreign-currency spend.
  let rates: Record<string, number> | null = null;
  let markupByCard: Map<string, number | null> | null = null;

  for (const txn of arr) {
    // Read exactly as a new message would be, which also recovers the right
    // bank for a row whose sender was never captured in the first place.
    const parsed = readSms(txn.sender || '', txn.sms_body!, now());
    if (!parsed) continue;

    let amountFixed = false;
    // A spend abroad stored before foreign amounts were understood holds a
    // rupee figure picked from elsewhere in the message, often the available
    // limit. Price it now, from the currency amount the message gave.
    // Not when it's been split or matched to a friend's payment: those were
    // made from the stored amount, and changing it alone would leave them off.
    const isForeign = parsed.currency && parsed.currency !== 'INR' && !txn.original_currency;
    const shared =
      isForeign &&
      rowsOf(
        await db.execute(
          `SELECT 1 FROM splits WHERE transaction_id = ? UNION ALL SELECT 1 FROM settlements WHERE transaction_id = ? LIMIT 1`,
          [txn.id, txn.id]
        )
      ).length > 0;
    if (isForeign && !shared) {
      rates ??= await getExchangeRates([parsed.currency]);
      if (!markupByCard) {
        const cardRows: any = (await db.execute('SELECT id, forex_markup FROM cards')).rows;
        markupByCard = new Map((cardRows?._array || cardRows || []).map((c: any) => [c.id, c.forex_markup]));
      }
      const price = priceInRupees(parsed.amount, parsed.currency, rates, txn.card_id ? markupByCard.get(txn.card_id) : null);
      await db.execute(
        `UPDATE transactions SET amount = ?, original_currency = ?, original_amount = ?, fx_rate = ?, fx_markup = ?,
           updated_at = ? WHERE id = ?`,
        [price.amount, price.original_currency, price.original_amount, price.fx_rate, price.fx_markup, now(), txn.id]
      );
      updated++;
      amountFixed = true;
    }

    // A name or bank already on the row beats finding none. The exception is
    // HDFC, which is what every unrecognised bank used to be called.
    const merchant = looksUnknown(parsed.merchant) && !looksUnknown(txn.merchant_raw) ? txn.merchant_raw : parsed.merchant;
    const bank = parsed.bank ?? (txn.bank === 'HDFC Bank' ? null : txn.bank);
    if (bank === txn.bank && merchant === txn.merchant_raw) continue;

    await db.execute('UPDATE transactions SET bank = ?, merchant_raw = ?, updated_at = ? WHERE id = ?', [
      bank,
      merchant,
      now(),
      txn.id,
    ]);
    if (!amountFixed) updated++;

    if (txn.type !== 'credit') continue;

    if (!looksLikePersonName(merchant)) {
      if (txn.needs_contact_match) {
        await db.execute('UPDATE transactions SET needs_contact_match = 0 WHERE id = ?', [txn.id]);
      }
      continue;
    }
    // Already sorted by the user, or about to be sorted below.
    if (txn.reviewed || parsed.kind) continue;

    const alias = await findAliasForName(merchant!);
    if (!alias) {
      if (!txn.needs_contact_match) {
        await db.execute('UPDATE transactions SET needs_contact_match = 1 WHERE id = ?', [txn.id]);
      }
      continue;
    }

    // Don't re-settle a credit that was already matched under its old
    // (wrong) name — only apply it the first time a name becomes known.
    const existing = await db.execute('SELECT id FROM settlements WHERE transaction_id = ?', [txn.id]);
    const existingRows: any = existing.rows;
    if ((existingRows?._array || existingRows || []).length > 0) continue;

    await applySettlement(alias.contact_id, alias.contact_name, txn.amount, txn.id);
    matched++;
  }

  return { updated, matched, sorted: await sortStoredMessages() };
};

/**
 * Finds the bill payments and salary among messages already stored, and the
 * rows that should never have been transactions (a due reminder, a voucher
 * code, the railway wallet's copy of what the bank already said). They leave
 * Review, and all but salary leave the spending totals.
 *
 * Only looks at rows with no kind, so it's safe to run again: what the user
 * has corrected is left alone. So is anything split or settled with a friend.
 */
export const sortStoredMessages = async (): Promise<number> => {
  const rows = rowsOf(
    await db.execute(
      `SELECT id, sender, sms_body, bank, merchant_raw, type, card_id FROM transactions
       WHERE kind IS NULL AND source = 'sms' AND sms_body IS NOT NULL AND sms_body != ''
         AND id NOT IN (SELECT transaction_id FROM splits WHERE transaction_id IS NOT NULL)
         AND id NOT IN (SELECT transaction_id FROM settlements WHERE transaction_id IS NOT NULL)`
    )
  );
  if (rows.length === 0) return 0;
  const salaryPayers = await loadSalaryPayers();
  const cards: Card[] = rowsOf(await db.execute('SELECT * FROM cards'));

  let sorted = 0;
  for (const txn of rows) {
    const read = readSms(txn.sender || '', txn.sms_body, '');
    let kind: TransactionKind | null = read?.kind ?? null;
    if (!kind && txn.type === 'credit' && isSalaryPayer(salaryPayers, txn.merchant_raw)) kind = 'salary';
    if (!kind && (isNotATransaction(txn.sms_body) || isDueReminder(txn.sms_body))) kind = 'ignored';
    if (!kind) continue;

    // A payment that reached a card pays off that card's dues; the bank's
    // side of it must not sit on a card, where it would count as a spend.
    const cardId =
      kind !== 'card_payment'
        ? txn.card_id
        : txn.type === 'credit'
          ? txn.card_id ?? cardPaidInto(cards, read?.bank ?? txn.bank, txn.sms_body)?.id ?? null
          : null;
    await db.execute(
      'UPDATE transactions SET kind = ?, card_id = ?, reviewed = 1, needs_contact_match = 0, updated_at = ? WHERE id = ?',
      [kind, cardId, new Date().toISOString(), txn.id]
    );
    sorted++;
  }
  return sorted;
};

// Bump whenever the parsers learn something that would change rows already
// stored, so an app update corrects them without the user having to ask.
const READER_VERSION = '1';
const READER_KEY = 'sms_reader_version';

export const rereadAfterUpdate = async (): Promise<void> => {
  if ((await getSetting(READER_KEY)) === READER_VERSION) return;
  await reparseStoredMessages();
  await setSetting(READER_KEY, READER_VERSION);
};

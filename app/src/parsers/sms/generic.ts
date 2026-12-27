import { extractTransactionAmount, extractMerchant, isDebitTransaction, isCreditTransaction } from './utils';

// "... Total Avail. Bal. INR 1,843.05. -Canara Bank"
const SIGNED_BY_BANK = /[-–]\s*((?:[A-Z][A-Za-z]+\s+){1,3}Bank|Bank\s+of\s+[A-Z][A-Za-z]+)\b/;

const labelsFor = (body: string, isDebit: boolean): { bank: string | null; merchant: string } => {
  const bank = body.match(SIGNED_BY_BANK)?.[1] ?? null;
  if (!isDebit && /\btowards\s+interest\b/i.test(body)) return { bank, merchant: 'Interest' };
  return { bank, merchant: extractMerchant(body, isDebit) || 'Unknown merchant' };
};

/** For a message that names none of the banks with a parser of their own. */
export const parseSms = (body: string, timestamp: string) => {
  const money = extractTransactionAmount(body);
  if (money === null) return null;

  const isDebit = isDebitTransaction(body);
  if (!isDebit && !isCreditTransaction(body)) return null;

  return {
    amount: money.amount,
    currency: money.currency,
    type: isDebit ? 'debit' : 'credit',
    ...labelsFor(body, isDebit),
    date: timestamp,
  };
};

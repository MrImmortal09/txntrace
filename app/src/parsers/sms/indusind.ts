import { extractTransactionAmount, extractMerchant, isDebitTransaction, isCreditTransaction, merchantFromWordings } from './utils';

export const canHandle = (sender: string): boolean => {
  return sender.toUpperCase().includes('INDUS');
};

const WORDINGS = [
  // "debited by Rs 82.00 towards someone@axl. RRN:..."
  /\btowards\s+([^\s@]+@[a-z]+)/i,
  // "credited for INR 300 towards N/CMS123/KKBK0000958/Kotak Securities Li. Call"
  /\btowards\s+(?:[^\s/]+\/)+([^/]+?)\.\s/i,
];

export const parseSms = (body: string, timestamp: string) => {
  const money = extractTransactionAmount(body);
  if (money === null) return null;

  const isDebit = isDebitTransaction(body);
  const isCredit = isCreditTransaction(body);
  
  if (!isDebit && !isCredit) return null;

  const merchant =
    merchantFromWordings(body, WORDINGS) ||
    (!isDebit && /\bInt\.\s*Pd\b/i.test(body) ? 'Interest' : null) ||
    extractMerchant(body, isDebit) ||
    'Unknown IndusInd Merchant';

  return {
    amount: money.amount,
    currency: money.currency,
    type: isDebit ? 'debit' : 'credit',
    merchant: merchant,
    date: timestamp,
    bank: 'IndusInd Bank'
  };
};

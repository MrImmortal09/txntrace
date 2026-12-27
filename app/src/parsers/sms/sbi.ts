import { extractTransactionAmount, extractMerchant, isDebitTransaction, isCreditTransaction, merchantFromWordings } from './utils';

export const canHandle = (sender: string): boolean => {
  return sender.toUpperCase().includes('SBI');
};

// The two ways SBI Card words a subscription renewing by itself.
const WORDINGS = [/\bat\s+(\S.*?)\s+against\s+E-mandate\b/i, /\bMerchant:\s*(.+?)\s+SiHub\b/i];

export const parseSms = (body: string, timestamp: string) => {
  const money = extractTransactionAmount(body);
  if (money === null) return null;

  const isDebit = isDebitTransaction(body);
  const isCredit = isCreditTransaction(body);
  
  if (!isDebit && !isCredit) return null;

  let merchant =
    merchantFromWordings(body, WORDINGS) ||
    (!isDebit && /\bcashback\b/i.test(body) ? 'Card cashback' : null) ||
    extractMerchant(body, isDebit) ||
    'Unknown SBI Merchant';

  // SBI Specific UPI overrides
  if (body.toLowerCase().includes('upi/')) {
    const upiMatch = body.match(/UPI\/(?:CRADJ\/)?(?:P2A\/)?([^/]+)/i);
    if (upiMatch) merchant = upiMatch[1].trim();
  }

  return {
    amount: money.amount,
    currency: money.currency,
    type: isDebit ? 'debit' : 'credit',
    merchant: merchant,
    date: timestamp,
    bank: 'SBI'
  };
};

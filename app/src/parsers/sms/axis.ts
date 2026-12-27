import { extractTransactionAmount, extractMerchant, isDebitTransaction, isCreditTransaction, merchantFromWordings } from './utils';

export const canHandle = (sender: string): boolean => {
  return sender.toUpperCase().includes('AXIS');
};

const WORDINGS = [
  // "using Axis Bank Credit Card no. XX1234 on 18-12-26 18:10:40 IST at DISTRICT DI. Avl limit"
  /\bIST\s+at\s+(.+?)\.\s+Avl\b/i,
  // Older: "Axis Bank Card no. XX1234 07-10-26 21:38:56 IST MAHARAJA RE Avl Limit"
  /\bIST\s+(.+?)\s+Avl\b/i,
];

export const parseSms = (body: string, timestamp: string) => {
  const money = extractTransactionAmount(body);
  if (money === null) return null;

  const isDebit = isDebitTransaction(body);
  const isCredit = isCreditTransaction(body);
  
  if (!isDebit && !isCredit) return null;

  const merchant = merchantFromWordings(body, WORDINGS) || extractMerchant(body, isDebit) || 'Unknown Axis Merchant';

  return {
    amount: money.amount,
    currency: money.currency,
    type: isDebit ? 'debit' : 'credit',
    merchant: merchant,
    date: timestamp,
    bank: 'Axis Bank'
  };
};

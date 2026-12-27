import { isRefundCredit } from '../../services/rewards/engine';
import { isCreditTransaction, isDebitTransaction } from './utils';

/**
 * What a transaction is when it's neither ordinary spending nor ordinary money
 * in. Stored in transactions.kind; NULL there means nothing special was found.
 * - card_payment: paying off a credit card, from either side of it
 * - salary: pay from a job
 * - plain: the user said it's neither of those, so it's never sorted again
 * - ignored: the message was never about money moving (see isNotATransaction)
 */
export type TransactionKind = 'card_payment' | 'salary' | 'plain' | 'ignored';

interface Parsed {
  type: string;
  merchant: string | null;
}

// The card's side of it:
// "We have received payment of Rs.500.00 via BBPS & the same has been credited to your SBI Credit Card."
// "Online Payment of Rs.500 vide Ref# ... was credited to your card ending 1234"
// "Payment of Rs 500.00 has been received on your ICICI Bank Credit Card XX1234"
const PAYMENT_REACHED_CARD =
  /\bpayment\b[\s\S]*\b(?:received|credited)\b[\s\S]{0,30}?\b(?:on|to|towards|for|against|in)\s+(?:[a-z]+\s+){0,5}card\b/i;
const PAYMENT_FAILED = /\b(?:failed|declined|unsuccessful|not\s+successful)\b/i;

// The bank account's side, from who was paid: an app that only pays card
// bills, or a payee that names the card.
const CARD_BILL_PAYEE = /^(?:cred(?:\s+club)?|cheq(?:\s+digital)?)$|\bcredit\s*card\b|^sbi\s*cards?\b|\bcard\s+(?:bill|payment)\b/i;
// "Rs 500 debited from A/c XX123 towards your HDFC Bank Credit Card XX1234"
const TOWARDS_CARD = /\b(?:towards|for)\s+(?:[a-z]+\s+){0,6}credit\s+card\b/i;

// A spend made with a card also names it, and isn't a payment towards it.
const SPENT_WITH_CARD =
  /\bspent\b|\bcard\s+(?:(?:no\.?|number|ending(?:\s+(?:in|with))?)\s*)?[x*]*\d{2,4}\s+(?:(?:is|was|has\s+been)\s+)?debited\b|\bdebited\s+(?:to|from|on)\s+(?:[a-z]+\s+){0,5}card\b/i;

// "SALARY" in the bank's own narration. A "salary account" is only an account.
const PAY = /\b(?:salary|payroll)\b(?!\s+(?:a\/c|acc(?:oun)?t)\b)/i;
const INTO_ACCOUNT = /\b(?:a\/c|acct?|account)\b/i;

/** Null when it reads as ordinary spending or money in. */
export const detectKind = (body: string, { type, merchant }: Parsed): 'card_payment' | 'salary' | null => {
  if (type === 'credit') {
    if (PAYMENT_REACHED_CARD.test(body)) {
      return isRefundCredit({ merchant_raw: merchant, sms_body: body }) || PAYMENT_FAILED.test(body) ? null : 'card_payment';
    }
    return PAY.test(body) && INTO_ACCOUNT.test(body) ? 'salary' : null;
  }
  if (SPENT_WITH_CARD.test(body)) return null;
  return CARD_BILL_PAYEE.test((merchant || '').trim()) || TOWARDS_CARD.test(body) ? 'card_payment' : null;
};

// Messages with an amount and a word like "credited" that aren't about money
// coming to or leaving the user. Each is from a real one that had been stored
// as a transaction.
const NOT_MONEY = [
  // The Indian Railways ticket wallet. Loading it is the spend, and the bank's
  // own message ("Indian Railways credited") has that. "credited to your RWallet
  // Account" is the same money arriving, and "debited from" it, a ticket, the
  // same money again.
  /\b(?:credited\s+to|debited\s+from)\s+your\s+R-?Wallet\b/i,
  // "account has been credited with up to Rs.300 off"
  /\bcredited\s+with\s+up\s+to\b/i,
  // "CREDITED: Rs.1000 * in your ... wallet": the star is for terms and conditions
  /\bcredited:\s*(?:rs\.?|inr|₹)\s*[\d,.]+\s*\*/i,
  // "cash back of Rs.500 credited to your account. Pls click withdraw: bit.ly/...", a scam
  /\bclick\s+(?:here\s+)?(?:to\s+)?withdraw\b/i,
];
// A gift voucher's code, sent after the bank's own message for buying it.
const VOUCHER = /\bvoucher\s+(?:code|value)\b/i;
const MONEY_MOVED = /\b(?:debited|spent|withdrawn)\b/i;

export const isNotATransaction = (body: string): boolean =>
  NOT_MONEY.some(pattern => pattern.test(body)) || (VOUCHER.test(body) && !MONEY_MOVED.test(body));

/**
 * "Total Amount of INR 500.00 is due on ICICI Bank Credit Card XX1234. Amount
 * will be debited ...". Never stored now, but earlier versions took it for a
 * debit, so the bill was counted once for the reminder and again when paid.
 */
export const isDueReminder = (body: string): boolean =>
  /\bis\s+due\s+(?:on|by)\b/i.test(body) && !isDebitTransaction(body) && !isCreditTransaction(body);

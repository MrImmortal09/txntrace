import {
  extractTransactionAmount,
  extractMerchant,
  cleanMerchantName,
  isDebitTransaction,
  isCreditTransaction,
  merchantFromWordings,
} from './utils';

export const canHandle = (sender: string): boolean => {
  return sender.toUpperCase().includes('ICICI');
};

// Real wordings, each with the name in its own place.
const WORDINGS = [
  // "Credit Card XX1234 debited for INR 60.00 on 01-Dec-26 for UPI-123456789012-R.K.ELEC. To dispute"
  /\bfor\s+UPI-\d+-(.+?)\.?\s+To\s+dispute\b/i,
  // "spent using ICICI Bank Card XX1234 on 17-Dec-26 on AMAZON PAY IN G. Avl Limit", and the older "at ... Avl Lmt"
  /\bspent\s+(?:using|on)\s+ICICI\s+Bank\s+(?:Credit\s+)?Card\s+\S+\s+on\s+\S+\s+(?:on|at)\s+(.+?)\.\s+Avl\b/i,
  // "is debited for Rs 500.00 on 20-Dec-26 at 10:00:00 for payment to Indian Railways from UPI App"
  /\bfor\s+payment\s+to\s+(.+?)\s+from\s+UPI\s+App\b/i,
  /\bfor\s+payment\s+received\s+from\s+(.+?)\s+via\s+UPI\s+App\b/i,
  // "towards SPOTIFY INDIA P via UPI AutoPay mandate", "towards Story TV for UPI Mandate"
  /\btowards\s+(.+?)\s+(?:via|for)\s+UPI\b/i,
  // "MAKEMYTRIP COM refund of Rs 500.00 credited to ICICI Bank Credit Card"
  /^\s*(.+?)\s+refund\s+of\s+Rs/i,
  // "credited:Rs. 500.00 on 20-Nov-26. Info NEFT-ABCDH26324000000-EMPLOYER. Available Balance"
  /\bInfo:?\s+(?:NEFT|RTGS|IMPS)-[A-Z0-9]+-(.+?)\.\s/i,
  // "debited Rs. 500.00 on 05-Oct-26 InfoEBA*EQ Trade .Avl Bal"
  /\bInfoEBA\*(.+?)\s*\.\s*Avl\b/i,
  // "debited from ICICI Bank Acc XX123 on 02-Nov-26 MPS*Airport L. Bal"
  /\b(?:MPS|MIN|VPS|IPS)\*(.+?)\.\s+Bal\b/i,
];

const specialMerchant = (body: string): string | null => {
  if (/\bCASH\s+WDL\b/i.test(body)) return 'Cash withdrawal';
  if (/\bInfoBIL\*INFT\b/i.test(body)) return 'Bank transfer';
  // "& Acct XX456 credited.IMPS:..." : a transfer to another account
  const toAccount = body.match(/&\s+Acct\s+X+(\d+)\s+credited/i);
  if (toAccount) return `Account ••${toAccount[1]}`;
  // An IMPS credit names the sender only by the end of their number.
  const fromMobile = body.match(/\bby\s+Account\s+linked\s+to\s+mobile\s+number\s+X*(\d+)/i);
  if (fromMobile) return `Mobile ••${fromMobile[1]}`;
  return merchantFromWordings(body, WORDINGS);
};

export const parseSms = (body: string, timestamp: string) => {
  const money = extractTransactionAmount(body);
  if (money === null) return null;

  const isDebit = isDebitTransaction(body);
  const isCredit = isCreditTransaction(body);
  
  if (!isDebit && !isCredit) return null;

  let merchant = extractMerchant(body, isDebit) || 'Unknown ICICI Merchant';

  // Specific ICICI overrides
  if (body.toLowerCase().includes('info-')) {
    const infoMatch = body.match(/Info-([^\.\n]+)/i);
    if (infoMatch) merchant = infoMatch[1].trim();
  }

  // "Dear Customer, Acct XX577 is credited with Rs 1.00 on 29-Aug-26 from Mr ANURAG
  // YADAV. UPI:..." — the shared FROM_PATTERN in utils.ts requires whitespace right
  // before the "UPI" boundary word, but ICICI puts a period there ("YADAV. UPI:"),
  // so it never matches and merchant falls through to "Unknown ICICI Merchant".
  const creditFromMatch = body.match(/from\s+([^.\n]+?)\.\s*UPI/i);
  if (creditFromMatch) merchant = cleanMerchantName(creditFromMatch[1]);

  // "ICICI Bank Acct XX577 debited for Rs 225.76 on 29-Aug-26; CONNAUGHT PLAZA
  // credited." — a UPI payment OUT, where the payee's name sits between the ";"
  // and "credited" rather than after "to/at/for", so none of the debit patterns
  // in utils.ts apply either.
  const debitToMatch = body.match(/;\s*([^.\n]+?)\s+credited/i);
  if (debitToMatch) merchant = cleanMerchantName(debitToMatch[1]);

  merchant = specialMerchant(body) ?? merchant;

  return {
    amount: money.amount,
    currency: money.currency,
    type: isDebit ? 'debit' : 'credit',
    merchant: merchant,
    date: timestamp,
    bank: 'ICICI Bank'
  };
};

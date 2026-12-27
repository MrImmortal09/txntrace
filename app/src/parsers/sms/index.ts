import { db } from '../../db/schema';
import { extractReference, extractDateFromSms, extractSenderAndBody, extractTransactionAmount } from './utils';
import { findAliasForName, applySettlement, looksLikePersonName } from '../../services/settlements';
import { matchCard, cardPaidInto, Card } from '../../services/cardMatching';
import { isSalaryPayer, loadSalaryPayers } from '../../services/transactionKinds';
import { getExchangeRates, isAwaitingRate, priceInRupees } from '../../services/exchangeRates';
import * as hdfc from './hdfc';
import * as icici from './icici';
import * as sbi from './sbi';
import * as axis from './axis';
import * as indusind from './indusind';
import * as yesbank from './yesbank';
import * as idfcfirst from './idfcfirst';
import * as generic from './generic';
import { detectKind, isNotATransaction, TransactionKind } from './kinds';

export interface RawSMS {
  id: string;
  sender: string;
  body: string;
  receivedAt: string;
  /** Which ingestion path delivered this: the Shortcuts automation, the message filter extension, or manual paste. */
  source?: 'shortcut' | 'filter' | 'manual';
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

/**
 * Stable id derived from the message itself rather than the delivery path.
 *
 * The Shortcuts automation and the filter extension can both hand us the same
 * SMS, each with its own generated UUID, so a UUID primary key would let the
 * duplicate through INSERT OR IGNORE. Bank bodies carry a reference number and
 * running balance, so sender+body is effectively unique; the day bucket guards
 * the rare case of a genuinely identical body being re-delivered later.
 */
export const contentKey = (sender: string, body: string, isoDate: string): string => {
  const day = isoDate.slice(0, 10);
  const normalized = `${sender.trim().toUpperCase()}|${body.replace(/\s+/g, ' ').trim()}|${day}`;

  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < normalized.length; i++) {
    const c = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
  }
  return `sms_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
};

const PARSERS = [hdfc, icici, sbi, axis, indusind, yesbank, idfcfirst];

/**
 * Guard for the sender-less fallback path.
 *
 * A "catch every message" Shortcuts automation also hands us personal messages,
 * and those can contain an amount plus a word like "paid" — enough for a parser
 * to invent a transaction. Requiring a banking marker as well keeps the review
 * queue from filling with chat.
 */
const BANK_MARKERS = /\b(a\/c|acct|account|avl\s*bal|available\s*bal|upi|imps|neft|rtgs|ref\s*no|txn|card\s*(no|ending|xx)|debited|credited|xx\d{2,}|x{2,}\d{2,})\b/i;

export const looksLikeBankSms = (body: string): boolean => BANK_MARKERS.test(body);


export const routeSms = (sender: string, body: string, timestamp: string) => {
  for (const parser of PARSERS) {
    if (parser.canHandle(sender)) {
      return parser.parseSms(body, timestamp);
    }
  }
  return null;
};

// For a message that names no bank we know. Trying each bank's parser in turn
// would file every one of these under the first in the list.
export const parseAnySms = (body: string, timestamp: string) => generic.parseSms(body, timestamp);

export interface ReadSms {
  amount: number;
  currency: string;
  type: string;
  merchant: string | null;
  date: string;
  bank: string | null;
  kind: 'card_payment' | 'salary' | null;
}

/**
 * What a message says, or null if it isn't about money moving. The one way in
 * for a new message, a pasted one and a stored one being read again, so all
 * three always agree.
 *
 * `trusted` is for a message the user pasted: it's taken as a bank's even
 * without the markers looksLikeBankSms wants.
 */
export const readSms = (
  sender: string,
  body: string,
  date: string,
  { bank, trusted }: { bank?: string; trusted?: boolean } = {}
): ReadSms | null => {
  if (isNotATransaction(body)) return null;
  const flat = body.replace(/\s+/g, ' ').trim();
  const parsed =
    (bank ? routeSms(bank, body, date) ?? routeSms(bank, flat, date) : null) ??
    (sender ? routeSms(sender, body, date) ?? routeSms(sender, flat, date) : null) ??
    // The bank's name in the text, for a sender that says nothing.
    routeSms(body, body, date) ??
    routeSms(flat, flat, date) ??
    (trusted || looksLikeBankSms(body) || looksLikeBankSms(flat)
      ? parseAnySms(body, date) ?? parseAnySms(flat, date)
      : null);
  if (!parsed) return null;

  const kind = detectKind(flat, parsed);
  // The card's own message names no payer, only that the payment arrived.
  const merchant = kind === 'card_payment' && parsed.type === 'credit' ? 'Card bill payment' : parsed.merchant;
  return { ...parsed, merchant, kind };
};

/**
 * The card a message belongs to. A bill payment is the exception to matchCard:
 * the bank account's side of it isn't a spend on any card, and the card's side
 * often doesn't give its digits.
 */
export const cardForSms = (cards: Card[], sender: string, body: string, read: ReadSms): Card | null => {
  if (read.kind === 'card_payment') return read.type === 'credit' ? cardPaidInto(cards, read.bank, body) : null;
  return matchCard(cards, sender, body) || matchCard(cards, sender, body.replace(/\s+/g, ' ').trim());
};

/** Salary also comes from a payer the user marked before, whatever the message says. */
const kindOf = (read: ReadSms, salaryPayers: Set<string>): TransactionKind | null =>
  read.kind ?? (read.type === 'credit' && isSalaryPayer(salaryPayers, read.merchant) ? 'salary' : null);

export const processSMSBatch = async (messages: RawSMS[]) => {
  if (!messages || messages.length === 0) return;

  console.log(`Processing ${messages.length} SMS messages...`);

  // Fetched once per batch rather than per message — the registry is small
  // and configured on the web app, so re-querying it per SMS would just be
  // wasted work.
  const cardsRes = await db.execute('SELECT * FROM cards');
  const cardRows: any = cardsRes.rows;
  const cards: Card[] = cardRows?._array || cardRows || [];

  // Only a spend abroad needs rates, and getting them can mean a network
  // call, so look first. A spend that finds no rate is stored at ₹0 and
  // priced later by convertPendingForeignAmounts.
  const neededCurrencies = [
    ...new Set(
      messages
        .map(m => (m.body ? extractTransactionAmount(m.body)?.currency : undefined))
        .filter((c): c is string => !!c && c !== 'INR')
    ),
  ];
  const rates = neededCurrencies.length ? await getExchangeRates(neededCurrencies) : {};
  const salaryPayers = await loadSalaryPayers();

  for (const msg of messages) {
    try {
      const rawBody = (msg.body || '').trim();
      if (!rawBody) continue;

      const { sender: detectedSender, body } = extractSenderAndBody(rawBody, msg.sender);
      const effectiveSender = detectedSender || (msg.sender || '').trim();
      const normalizedBody = body.replace(/\s+/g, ' ').trim();

      const smsDate = extractDateFromSms(body) || extractDateFromSms(normalizedBody);
      const date = smsDate || msg.receivedAt || new Date().toISOString();

      const parsed = readSms(effectiveSender, body, date);

      const reference = extractReference(body) || extractReference(normalizedBody);
      const logKey = contentKey(effectiveSender, body, date);
      const txnKey = reference ? `sms_ref_${reference}` : logKey;

      let location: string | null = msg.location ? msg.location.trim() : null;
      let latitude: number | null =
        msg.latitude !== undefined && msg.latitude !== null && !isNaN(msg.latitude) ? Number(msg.latitude) : null;
      let longitude: number | null =
        msg.longitude !== undefined && msg.longitude !== null && !isNaN(msg.longitude) ? Number(msg.longitude) : null;

      // If location is provided as "lat, lng" text, parse coordinates
      if (location && (latitude === null || longitude === null)) {
        const coordMatch = location.match(/^([-+]?\d{1,2}(?:\.\d+)?),\s*([-+]?\d{1,3}(?:\.\d+)?)$/);
        if (coordMatch) {
          latitude = parseFloat(coordMatch[1]);
          longitude = parseFloat(coordMatch[2]);
        }
      }

      // If coordinates are present but textual location is not, format as "lat, lng"
      if (!location && latitude !== null && longitude !== null) {
        location = `${latitude}, ${longitude}`;
      }

      if (parsed) {
        const card = cardForSms(cards, effectiveSender, body, parsed);
        // A bill payment or salary is already sorted, so it skips Review.
        const kind = kindOf(parsed, salaryPayers);
        // parsed keeps what the message said (logged below); price is what's stored.
        const price = priceInRupees(parsed.amount, parsed.currency, rates, card?.forex_markup);

        // Raw sender/body are kept alongside the parsed fields — not for display,
        // but so a bad extraction (wrong merchant, wrong amount) can be diagnosed
        // and re-parsed later without needing the message to still exist on-device.
        const insertResult = await db.execute(
          `INSERT OR IGNORE INTO transactions
            (id, bank, amount, type, merchant_raw, date, source, sender, sms_body, reference, card_id, location, latitude, longitude,
             original_currency, original_amount, fx_rate, fx_markup, kind, reviewed)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            txnKey,
            parsed.bank,
            price.amount,
            parsed.type,
            parsed.merchant,
            parsed.date,
            'sms',
            effectiveSender,
            body,
            reference,
            card?.id ?? null,
            location,
            latitude,
            longitude,
            price.original_currency,
            price.original_amount,
            price.fx_rate,
            price.fx_markup,
            kind,
            kind ? 1 : 0,
          ]
        );

        // Only run friend-matching on a row that was actually just inserted —
        // rowsAffected is 0 when INSERT OR IGNORE skipped a duplicate (same
        // reference number seen twice), and re-running settlement against a
        // transaction already processed would mark a second split settled for
        // money that was only ever received once.
        if (insertResult.rowsAffected > 0 && !kind && parsed.type === 'credit' && looksLikePersonName(parsed.merchant)) {
          const alias = await findAliasForName(parsed.merchant!);
          // A foreign credit still at ₹0 waits to be matched by hand once it's
          // priced; settling now would record a ₹0 payment.
          if (alias && !isAwaitingRate(price)) {
            await applySettlement(alias.contact_id, alias.contact_name, price.amount, txnKey);
          } else {
            await db.execute('UPDATE transactions SET needs_contact_match = 1 WHERE id = ?', [txnKey]);
          }
        }
      } else {
        console.log(`No parser found or could not parse SMS from sender: ${effectiveSender || 'unknown'}`);
      }

      // Logged unconditionally — a failed parse is the case most worth seeing
      // later, since it never produces a transaction row to inspect otherwise.
      await db.execute(
        `INSERT OR IGNORE INTO sms_log
          (id, sender, body, received_at, source, status, bank, amount, type, merchant, reference, logged_at, location, currency)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          logKey,
          effectiveSender,
          body,
          date,
          msg.source ?? 'shortcut',
          parsed ? 'parsed' : 'unparsed',
          parsed?.bank ?? null,
          parsed?.amount ?? null,
          parsed?.type ?? null,
          parsed?.merchant ?? null,
          reference,
          new Date().toISOString(),
          location,
          parsed?.currency ?? null,
        ]
      );
    } catch (error) {
      console.error('Failed to process SMS:', error);
    }
  }
};

export interface IngestManualSMSParams {
  body: string;
  sender?: string;
  bank?: string;
}

export interface IngestManualSMSResult {
  success: boolean;
  duplicate?: boolean;
  transaction?: {
    id: string;
    bank: string | null;
    amount: number;
    type: 'debit' | 'credit';
    merchant: string | null;
    date: string;
    /** Set when it was sorted on its own, so it won't be in Review. */
    kind?: TransactionKind | null;
  };
  error?: string;
}

export const previewParsedSMS = (rawBody: string, rawSender?: string, bankOverride?: string) => {
  const trimmed = (rawBody || '').trim();
  if (!trimmed) {
    return null;
  }

  const { sender: detectedSender, body } = extractSenderAndBody(trimmed, rawSender);
  const effectiveSender = bankOverride || detectedSender;
  const normalizedBody = body.replace(/\s+/g, ' ').trim();
  const now = new Date().toISOString();
  const date = extractDateFromSms(body) || now;
  const parsed = readSms(effectiveSender, body, date, { bank: bankOverride, trusted: true });

  const reference = extractReference(body) || extractReference(normalizedBody);

  return {
    sender: effectiveSender,
    body,
    date,
    reference,
    parsed,
  };
};

export const ingestManualSMS = async (params: IngestManualSMSParams): Promise<IngestManualSMSResult> => {
  if (!params.body || !params.body.trim()) {
    return { success: false, error: 'Please enter or paste an SMS message.' };
  }

  const { sender: detectedSender, body } = extractSenderAndBody(params.body, params.sender);
  const effectiveSender = params.bank || detectedSender;
  const normalizedBody = body.replace(/\s+/g, ' ').trim();
  const now = new Date().toISOString();
  const date = extractDateFromSms(body) || now;

  const parsed = readSms(effectiveSender, body, date, { bank: params.bank, trusted: true });

  const reference = extractReference(body) || extractReference(normalizedBody);
  const logKey = contentKey(effectiveSender, body, date);
  const txnKey = reference ? `sms_ref_${reference}` : logKey;

  if (!parsed) {
    // Log as unparsed so there's an audit trail in sms_log
    try {
      await db.execute(
        `INSERT OR IGNORE INTO sms_log
          (id, sender, body, received_at, source, status, bank, amount, type, merchant, reference, logged_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          logKey,
          effectiveSender,
          body,
          date,
          'manual',
          'unparsed',
          null,
          null,
          null,
          null,
          reference,
          now,
        ]
      );
    } catch (e) {
      console.error('Failed to log unparsed manual SMS:', e);
    }

    return {
      success: false,
      error: 'Could not extract transaction details. Make sure the message includes an amount (e.g. Rs 500) and debit/credit status.',
    };
  }

  try {
    const cardsRes = await db.execute('SELECT * FROM cards');
    const cardRows: any = cardsRes.rows;
    const cards: Card[] = cardRows?._array || cardRows || [];
    const card = cardForSms(cards, effectiveSender, body, parsed);
    const kind = kindOf(parsed, await loadSalaryPayers());

    // Check if already exists in transactions
    const existingRes = await db.execute(
      'SELECT id, bank, amount, type, merchant_raw, date FROM transactions WHERE id = ?',
      [txnKey]
    );
    const existingRows: any = existingRes.rows;
    const existingArr = existingRows?._array || existingRows || [];
    if (existingArr.length > 0) {
      const existingTxn = existingArr[0];
      return {
        success: true,
        duplicate: true,
        transaction: {
          id: existingTxn.id,
          bank: existingTxn.bank,
          amount: existingTxn.amount,
          type: existingTxn.type,
          merchant: existingTxn.merchant_raw,
          date: existingTxn.date,
        },
      };
    }

    // After the duplicate check: a re-pasted message shouldn't wait on the network.
    const rates = parsed.currency && parsed.currency !== 'INR' ? await getExchangeRates([parsed.currency]) : {};
    const price = priceInRupees(parsed.amount, parsed.currency, rates, card?.forex_markup);

    const insertResult = await db.execute(
      `INSERT OR IGNORE INTO transactions
        (id, bank, amount, type, merchant_raw, date, source, sender, sms_body, reference, card_id, created_at, updated_at,
         original_currency, original_amount, fx_rate, fx_markup, kind, reviewed)
       VALUES (?, ?, ?, ?, ?, ?, 'sms', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        txnKey,
        parsed.bank,
        price.amount,
        parsed.type,
        parsed.merchant,
        parsed.date,
        effectiveSender,
        body,
        reference,
        card?.id ?? null,
        now,
        now,
        price.original_currency,
        price.original_amount,
        price.fx_rate,
        price.fx_markup,
        kind,
        kind ? 1 : 0,
      ]
    );

    if (insertResult.rowsAffected > 0 && !kind && parsed.type === 'credit' && looksLikePersonName(parsed.merchant)) {
      const alias = await findAliasForName(parsed.merchant!);
      if (alias && !isAwaitingRate(price)) {
        await applySettlement(alias.contact_id, alias.contact_name, price.amount, txnKey);
      } else {
        await db.execute('UPDATE transactions SET needs_contact_match = 1 WHERE id = ?', [txnKey]);
      }
    }

    await db.execute(
      `INSERT OR IGNORE INTO sms_log
        (id, sender, body, received_at, source, status, bank, amount, type, merchant, reference, logged_at, currency)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        logKey,
        effectiveSender,
        body,
        date,
        'manual',
        'parsed',
        parsed.bank,
        parsed.amount,
        parsed.type,
        parsed.merchant,
        reference,
        now,
        parsed.currency ?? null,
      ]
    );

    return {
      success: true,
      duplicate: false,
      transaction: {
        id: txnKey,
        bank: parsed.bank,
        amount: price.amount,
        type: parsed.type as 'debit' | 'credit',
        merchant: parsed.merchant,
        date: parsed.date,
        kind,
      },
    };
  } catch (error: any) {
    console.error('Failed to ingest manual SMS:', error);
    return {
      success: false,
      error: error?.message || 'Failed to save transaction to database.',
    };
  }
};


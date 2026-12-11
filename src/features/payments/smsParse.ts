// Reads a bank or UPI payment message (the text of an SMS or app alert) into the pieces of a payment. Pure text work: no
// DOM, no storage, no network, so the browser and the Node test runner share this file. The text never leaves the phone.
//
// It is built for the common Indian formats ("Rs 450.00 debited from A/c XX1234 ... UPI Ref 4012..."), not for one bank. What
// it cannot read it says so (see `problem`), so a miss is never a silently wrong payment.
import { METHODS, catKey, parseAmount } from '../../core/logic.ts';
import type { EntryKind, Method } from '../../core/logic.ts';
import { tr } from '../../core/i18n.ts';
import { trimTrailing } from '../../core/trimEnd.ts';

export interface ParsedMessage {
  kind: EntryKind; // 'in' for a message about money received (credited, refund, cashback)
  incomeCategory: string | null; // for money in: the built-in income category the words point to (refund, cashback, salary, interest)
  amount: number;
  merchant: string | null;
  date: string | null; // YYYY-MM-DD, null = not in the message (today)
  method: Method | null;
  card?: 'bill' | 'refund'; // a message about a credit card: its bill was paid, or money went back on it (2.4)
  ref: string | null; // the bank's reference number, used to notice the same message pasted twice
}

export type MessageResult = { ok: true; payment: ParsedMessage } | { ok: false; problem: string };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const OUT = /\b(debited|spent|paid|payment of|purchase|withdrawn|withdrawal|sent|dr)\b/i;
const IN = /\b(credited|received|deposited|refund(?:ed)?|cr)\b/i;
const pad = (n: number) => String(n).padStart(2, '0');

function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const t = new Date(y, m - 1, d);
  return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}

export function findDate(text: string, today: string): string | null {
  const year = (y: number) => (y < 100 ? 2000 + y : y);
  let iso: string | null = null;
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (m) iso = validDate(+m[1]!, +m[2]!, +m[3]!);
  if (!iso && (m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/.exec(text))) iso = validDate(year(+m[3]!), +m[2]!, +m[1]!); // day first
  if (!iso && (m = /\b(\d{1,2})[- ]?([A-Za-z]{3})[a-z]*[- ,.]*(\d{2,4})\b/.exec(text))) {
    const mo = MONTHS.indexOf(m[2]!.toLowerCase()) + 1;
    if (mo) iso = validDate(year(+m[3]!), mo, +m[1]!);
  }
  return iso && iso <= today ? iso : null; // a date that has not happened yet is not trusted
}

// The words that make the amount after them a balance or a limit, not what was paid. A word only has to end with one ("AvlBal").
const NOT_PAID = ['bal', 'balance', 'available', 'avl', 'limit', 'outstanding', 'due'];

/** Whether the text before an amount ends with a balance word: "Avl Bal: ", "limit - ", "balance is ", "Bal is: ". Only signs may stand
 *  between the word and the amount, and after an "is" only spaces or a colon. */
export function afterBalanceWord(before: string): boolean {
  const words = before.match(/\w+/g) ?? [];
  const last = words.at(-1);
  if (last === undefined) return false;
  const balance = (w: string | undefined): boolean => w !== undefined && NOT_PAID.some((k) => w.endsWith(k));
  if (balance(last)) return true;
  const rest = before.slice(before.lastIndexOf(last) + last.length).trim();
  if (!last.endsWith('is') || (rest !== '' && rest !== ':')) return false;
  return balance(last === 'is' ? words.at(-2) : last.slice(0, -2));
}

// The first amount that is not a balance or a limit.
function findAmount(text: string): number | null {
  const re = /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/gi;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const before = text.slice(Math.max(0, m.index - 24), m.index).toLowerCase();
    if (afterBalanceWord(before)) continue;
    const amt = parseAmount(m[1]!.replace(/,/g, ''));
    if (amt !== null) return amt;
  }
  return null;
}

const tidy = (s: string): string =>
  trimTrailing(s.replace(/[_*]+/g, ' ').replace(/\s+/g, ' ').trim(), '.,;:-').trim()
    .toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** A UPI handle without the long number some banks add at its end: "swiggy.1234567" is "swiggy". */
export function withoutLongNumber(handle: string): string {
  const head = trimTrailing(handle, '0123456789');
  if (handle.length - head.length < 5) return handle;
  const sep = head.at(-1);
  return sep !== undefined && '.-_'.includes(sep) ? head.slice(0, -1) : head;
}

// A name in a message: a letter or digit, then up to 40 more, stopping before one of the words that follow a name.
const NAME = "([A-Z0-9][A-Z0-9 &.'*_-]{1,40}?)";
const stopBefore = (words: readonly string[]): string => `(?=\\s+(?:${words.join('|')})\\b|[.,;(]|\\s*$)`;
const AFTER_MERCHANT = ['on', 'via', 'using', 'ref', 'from', 'upi', 'txn', 'trf', 'with', 'for', 'avl', 'bal', 'if'];
const AFTER_SENDER = ['on', 'via', 'using', 'ref', 'upi', 'txn', 'trf', 'with', 'for', 'avl', 'bal', 'a\\/c', 'ac'];
const MERCHANT_RE = new RegExp(`\\b(?:at|to|towards|merchant|info:?)\\s+${NAME}${stopBefore(AFTER_MERCHANT)}`, 'i');
const SENDER_RE = new RegExp(`\\bfrom\\s+(?:vpa\\s+)?${NAME}(?=@|${stopBefore(AFTER_SENDER).slice(3)}`, 'i');
const REF_WORDS = ['ref(?:erence)?(?:\\s*(?:no|number|id))?', 'rrn', 'utr', 'txn\\s*id', 'txn\\s*no'];
const REF_RE = new RegExp(`\\b(?:${REF_WORDS.join('|')})\\W{0,3}([A-Z0-9]{6,})`, 'i');

function findMerchant(text: string): string | null {
  // UPI/DR/412345678901/SWIGGY/... and UPI-412345678901-SWIGGY
  let m = /UPI[/-](?:DR|CR)?[/-]?\d{6,}[/-]([A-Z0-9 &.*_]{2,40})/i.exec(text);
  if (m) return tidy(m[1]!);
  // a UPI address: swiggy@icici -> Swiggy
  m = /\b(?:to|at|vpa|paid to)\s+(?:vpa\s+)?([A-Z0-9._-]{2,40})@[A-Z0-9]+/i.exec(text);
  if (m) return tidy(withoutLongNumber(m[1]!));
  m = MERCHANT_RE.exec(text);
  if (m && !/^(?:your|a\/c|ac|acct|account|bank|card)\b/i.test(m[1]!)) return tidy(m[1]!);
  return null;
}

// Money in names who it came from after "from" ("credited ... from rahul@okaxis", "received from Acme Pvt Ltd").
function findSender(text: string): string | null {
  const m = SENDER_RE.exec(text);
  if (!m || /^(?:your|a\/c|ac|acct|account|bank|card)\b/i.test(m[1]!)) return null;
  return tidy(withoutLongNumber(m[1]!));
}

// The words that point to one of the built-in income categories; null when none does (the person picks).
const INCOME_HINTS: readonly (readonly [RegExp, string])[] = [
  [/\brefund(?:ed)?\b|\breversal\b|\breversed\b/i, 'Refund'],
  [/\bcash ?back\b/i, 'Cashback'],
  [/\bsalary\b|\bsal\b|\bpayroll\b/i, 'Salary'],
  [/\binterest\b|\bdividend\b/i, 'Interest & dividends'],
];
export const incomeHint = (text: string): string | null => INCOME_HINTS.find(([re]) => re.test(text))?.[1] ?? null;

function findMethod(text: string): Method | null {
  const t = text.toLowerCase();
  let m: Method | null = null;
  if (/\bupi\b|@[a-z]{2,}\b|\bvpa\b|\bimps\b|\bneft\b/.test(t)) m = 'UPI';
  if (/\b(?:debit|credit)?\s*card\b|\bpos\b|\bxx\d{4}\b.*\bcard\b/.test(t) && !/\bupi\b/.test(t)) m = 'Card';
  if (/\batm\b|\bcash withdrawal\b|\bcash\b/.test(t)) m = 'Cash';
  return m && (METHODS as readonly string[]).includes(m) ? m : null;
}

function findRef(text: string): string | null {
  const m = REF_RE.exec(text);
  return m ? m[1]!.toUpperCase() : null;
}

// "Payment of Rs 12,400 received on your Credit Card", or "Rs 12,400 debited from A/c ... towards payment of your Credit Card": the
// card's bill was paid, so it is not a purchase. A refund or cashback credited to a credit card goes back on it; one credited to a bank
// account ("to your Savings A/c ... for Credit Card spends") does not. A message about something spent, paid or debited is neither,
// whatever it promises after.
const SPEND = /\b(?:spent|paid|purchased?|debited|withdrawn|used|sent)\b/i;
const BILL_PAID = [
  /\bpayment\b.{0,80}?\b(?:received|credited)\b.{0,30}?\b(?:on|to|towards|in|for)\b.{0,40}?\bcredit\s*card\b/i,
  /\b(?:received|credited)\b.{0,60}?\bpayment\b.{0,60}?\b(?:on|to|towards|for)\b.{0,40}?\bcredit\s*card\b/i,
];
const BILL_DEBITED = /\bdebited\b.{0,80}?\btowards\s+(?:the\s+)?payment\s+of\b.{0,40}?\bcredit\s*card\b/i;
const MONEY_BACK = /\b(?:refund(?:ed)?|revers(?:al|ed)|cash ?back)\b/i;
const TO_ACCOUNT = /\bcredited\s+(?:to|in|into)\s+(?:your\s+)?(?:(?:savings|current|salary)\s+)?(?:a\/c|ac|acct|account)\b/i;

function cardMessage(text: string): 'bill' | 'refund' | undefined {
  if (!/\bcredit\s*card\b/i.test(text)) return undefined;
  const back = MONEY_BACK.exec(text);
  const spend = SPEND.exec(text);
  const first = (m: RegExpExecArray | null) => m?.index ?? Number.POSITIVE_INFINITY;
  for (const re of BILL_PAID) {
    const m = re.exec(text);
    if (m && first(spend) > m.index + m[0].length && first(back) > m.index) return 'bill';
  }
  const debited = BILL_DEBITED.exec(text);
  if (debited && first(back) > debited.index && first(spend) === debited.index) return 'bill'; // nothing spent before it
  if (!back || TO_ACCOUNT.test(text)) return undefined;
  return first(spend) > back.index && /\b(?:credited|processed|received|refunded|reversed|posted)\b/i.test(text) ? 'refund' : undefined;
}

export function parseMessage(raw: string, today: string): MessageResult {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (text === '') return { ok: false, problem: tr('Paste a payment message first.') };
  if (/\b(?:otp|one[- ]time password|verification code|do not share)\b/i.test(text) && !/debited|spent|paid/i.test(text)) {
    return { ok: false, problem: tr('That looks like a one-time password, not a payment. Nothing was filled in.') };
  }
  const amount = findAmount(text);
  if (amount === null) return { ok: false, problem: tr('No amount found in that message. Type the payment in below.') };
  const out = OUT.exec(text);
  const into = IN.exec(text);
  const card = cardMessage(text);
  const kind: EntryKind = card === 'refund' || (into && (!out || into.index < out.index)) ? 'in' : 'out';
  const merchant = kind === 'in' ? (findSender(text) ?? findMerchant(text)) : findMerchant(text);
  const incomeCategory = kind === 'in' ? incomeHint(text) : null;
  const found = findMethod(text);
  const method = card === 'bill' && found === 'Card' ? null : found; // "credit card" names what was paid, not how: a card bill is never paid by card
  return { ok: true, payment: { kind, incomeCategory, amount, merchant, date: findDate(text, today), method, ref: findRef(text), ...(card ? { card } : {}) } };
}

// ---------------------------------------------------------------- the note, and noticing the same message twice
export function noteFor(p: ParsedMessage): string {
  return [p.merchant, p.ref ? `ref ${p.ref}` : null].filter(Boolean).join(' · ').slice(0, 200);
}

export function alreadyAdded(entries: readonly { note: string; deleted_at: string | null }[], ref: string | null): boolean {
  return ref !== null && entries.some((e) => e.deleted_at === null && e.note.toUpperCase().includes(ref));
}

// ---------------------------------------------------------------- the category to suggest
const WORDS: [RegExp, string][] = [
  [/swiggy|zomato|restaurant|cafe|dominos|pizza|kfc|mcdonald|starbucks|eatery|dhaba|bakery/i, 'Eating out'],
  [/bigbasket|blinkit|zepto|dmart|grocer|instamart|jiomart|supermarket|vegetable|kirana/i, 'Groceries'],
  [/uber|ola\b|rapido|petrol|fuel|irctc|metro|redbus|fastag|indian oil|bharat petroleum|hpcl|shell/i, 'Transport & fuel'],
  [/electricity|bescom|msedcl|airtel|jio|vodafone|vi\b|recharge|broadband|gas|water bill|postpaid|tata power/i, 'Bills'],
  [/amazon|flipkart|myntra|ajio|nykaa|meesho|decathlon|croma/i, 'Shopping'],
  [/pharmacy|apollo|medplus|netmeds|pharmeasy|hospital|clinic|diagnostic|lab\b/i, 'Health'],
];

// What the person chose last time for the same merchant, else a well-known word; always a category that is in their list.
export function suggestCategory(
  merchant: string | null,
  entries: readonly { note: string; category: string; deleted_at: string | null; created_at: string }[],
  categories: readonly { name: string }[],
): string | null {
  if (!merchant) return null;
  const known = new Map(categories.map((c) => [catKey(c.name), c.name]));
  const key = merchant.toLowerCase();
  let latest: { category: string; created_at: string } | null = null;
  for (const e of entries) {
    if (e.deleted_at === null && e.note.toLowerCase().includes(key) && (!latest || e.created_at > latest.created_at)) latest = e;
  }
  const own = latest ? known.get(catKey(latest.category)) : undefined;
  if (own) return own;
  for (const [re, cat] of WORDS) if (re.test(merchant)) return known.get(catKey(cat)) ?? null;
  return null;
}

// A message handed to the app in its address (https://.../#sms=<the message, URL-encoded>), for a phone shortcut that sends a bank message
// straight to Add expense. It rides after the #, which browsers never send to a server.
export function smsFromHash(hash: string): string | null {
  const m = /^#sms=([\s\S]+)$/.exec(hash);
  if (!m) return null;
  let text: string;
  try { text = decodeURIComponent(m[1]!.replace(/\+/g, ' ')); } catch { return null; }
  return cleanShared(text);
}

/** A message handed over from outside (the address, or Share in the Android app): trimmed, at most 2,000 characters, null when empty. */
export function cleanShared(text: string): string | null {
  const t = text.trim().slice(0, 2000);
  return t === '' ? null : t;
}

// Also bundled into the client (see client/src/shared.test.ts): keep this file and its imports free of
// Node-only modules (`node:*`, packages); relative imports of other such pure files only.
import type { BookingType, ExpenseCategory, Organizer } from './types.ts';

export type Totals = { total: number; paid: number; toPay: number; remaining: number | null; byCategory: Record<ExpenseCategory, number> };

export const BOOKING_TYPES: readonly BookingType[] = ['lodging', 'transport', 'activity', 'other'];
export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = ['lodging', 'transport', 'food', 'activity', 'other'];
/** Largest amount (or budget) one item may hold, in minor units: sums of thousands of them stay exact. */
export const MAX_AMOUNT = 999_999_999_999;
/** Most digits typed before the decimal separator. */
const MAX_INT_DIGITS = 9;

/** Digits after the decimal separator in `currency` (2 when the code is unknown). */
export function minorDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** Booking types are counted under the expense category of the same name. */
const categoryOf: Record<BookingType, ExpenseCategory> = { lodging: 'lodging', transport: 'transport', activity: 'activity', other: 'other' };

/** Total = booking prices + expenses; paid = the same over paid items; remaining = budget − total (null without a budget). */
export function totalsOf(o: Pick<Organizer, 'budgetPlanned' | 'bookings' | 'expenses'>): Totals {
  const byCategory = { lodging: 0, transport: 0, food: 0, activity: 0, other: 0 } as Record<ExpenseCategory, number>;
  let total = 0;
  let paid = 0;
  const add = (amount: number, isPaid: boolean, category: ExpenseCategory) => {
    total += amount;
    if (isPaid) paid += amount;
    byCategory[category] += amount;
  };
  for (const b of o.bookings) if (b.price !== null) add(b.price, b.paid, categoryOf[b.type]);
  for (const e of o.expenses) add(e.amount, e.paid, e.category);
  return { total, paid, toPay: total - paid, remaining: o.budgetPlanned === null ? null : o.budgetPlanned - total, byCategory };
}

/**
 * An amount kept as the same number when the trip changes currency: 12,50 € becomes ¥13 (fewer decimals: rounded half up),
 * ¥13 becomes 13,00 €. No exchange rate is ever applied.
 */
export function convertMinor(amount: number, from: string, to: string): number {
  const shift = minorDigits(to) - minorDigits(from);
  if (shift >= 0) return amount * 10 ** shift;
  const div = 10 ** -shift;
  return Math.floor((amount + div / 2) / div);
}

/** The organizer in another currency, every amount keeping its number (see `convertMinor`); unchanged if the currency is the same. */
export function withCurrency<T extends Pick<Organizer, 'currency' | 'budgetPlanned' | 'bookings' | 'expenses'>>(o: T, to: string): T {
  if (o.currency === to) return o;
  const c = (v: number) => convertMinor(v, o.currency, to);
  return {
    ...o,
    currency: to,
    budgetPlanned: o.budgetPlanned === null ? null : c(o.budgetPlanned),
    bookings: o.bookings.map((b) => (b.price === null ? b : { ...b, price: c(b.price) })),
    expenses: o.expenses.map((e) => ({ ...e, amount: c(e.amount) })),
  };
}

/** How the currency is written around a number: its code and its signs in French and English ("€", "$", "$US", "CHF"…). */
function marksOf(currency: string): string[] {
  const marks = new Set([currency.toUpperCase()]);
  for (const locale of ['en', 'fr']) {
    for (const currencyDisplay of ['symbol', 'narrowSymbol'] as const) {
      try {
        for (const p of new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay }).formatToParts(1)) if (p.type === 'currency') marks.add(p.value.toUpperCase());
      } catch { /* unknown code: the code alone */ }
    }
  }
  return [...marks].sort((a, b) => b.length - a.length);
}

/** Spaces that group thousands: ordinary, no-break, narrow no-break, thin; and the Swiss apostrophes. */
const GROUP_SPACE = /[\s   '’]/g;

/** Integer digits split in groups: one group of any length, or a first group of 1–3 digits not starting with 0 then groups of 3. */
function wholeOf(groups: string[]): string | null {
  if (groups.some((g) => !/^\d+$/.test(g))) return null;
  if (groups.length > 1 && (!/^[1-9]\d{0,2}$/.test(groups[0]) || groups.slice(1).some((g) => g.length !== 3))) return null;
  return groups.join('');
}

/**
 * A typed amount in minor units, or null when it is empty or not an amount.
 * Accepts "12,50", "12.5", "1 234,56", "1,234.56", "1.234,56", "1'234.50", and the trip currency's own sign or code around it.
 * A lone separator followed by exactly three digits is ambiguous ("1,234": 1 234 or 1,234?) and refused, unless the currency
 * has three decimals (then they are its decimals) or none (then it groups thousands).
 * Refuses signs, exponents, more than 9 digits before the separator and more decimals than the currency has.
 */
export function parseAmount(input: string, currency: string): number | null {
  const digits = minorDigits(currency);
  let s = input.trim();
  for (const mark of marksOf(currency)) {
    const up = s.toUpperCase();
    if (up.startsWith(mark)) { s = s.slice(mark.length).trim(); break; }
    if (up.endsWith(mark)) { s = s.slice(0, s.length - mark.length).trim(); break; }
  }
  if (!/^[\d.,'’\s   ]+$/.test(s) || !/\d/.test(s)) return null;
  s = s.replace(GROUP_SPACE, ' ');
  // Which punctuation mark, if any, is the decimal separator.
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let decimal: '.' | ',' | null = null;
  if (lastDot >= 0 && lastComma >= 0) decimal = lastDot > lastComma ? '.' : ',';
  else if (lastDot >= 0 || lastComma >= 0) {
    const mark = lastDot >= 0 ? '.' : ',';
    const after = s.length - s.lastIndexOf(mark) - 1;
    if (s.split(mark).length - 1 > 1) decimal = null;            // "1,234,567": several, so thousands
    else if (after === 3 && digits !== 3) {                      // "1,234": thousands only in a currency without decimals
      if (digits !== 0) return null;
    } else if (after >= 1 && after <= digits) decimal = mark;    // "12,50"
    else return null;
  }
  let intPart = s.trim();
  let frac = '';
  if (decimal) {
    const at = intPart.lastIndexOf(decimal);
    frac = intPart.slice(at + 1);
    intPart = intPart.slice(0, at).trim();
    if (!/^\d+$/.test(frac) || frac.length > digits) return null;
  }
  const whole = intPart === '' && frac ? '0' : wholeOf(intPart.split(/[ .,]/));
  if (whole === null) return null;
  const significant = whole.replace(/^0+(?=\d)/, '');
  if (significant.length > MAX_INT_DIGITS) return null;
  const minor = Number(significant) * 10 ** digits + Number(frac.padEnd(digits, '0') || '0');
  return Number.isSafeInteger(minor) && minor <= MAX_AMOUNT ? minor : null;
}

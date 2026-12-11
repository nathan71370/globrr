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

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A typed amount in minor units, or null when it is empty or not an amount.
 * Accepts "12,50", "12.5", "1 234,56", "1,234.56", "1'234.50", a currency symbol or the code around it.
 * A lone separator followed by more digits than the currency has decimals, exactly three, is a thousands separator ("1,234").
 * Refuses signs, exponents, more than 9 digits before the separator and more decimals than the currency has.
 */
export function parseAmount(input: string, currency: string): number | null {
  const digits = minorDigits(currency);
  let s = input.trim()
    .replace(new RegExp(`^(?:\\p{Sc}|${escape(currency)}\\b)\\s*`, 'iu'), '')
    .replace(new RegExp(`\\s*(?:\\p{Sc}|\\b${escape(currency)})$`, 'iu'), '');
  if (!/^[\d.,'’\s]+$/.test(s) || !/\d/.test(s)) return null;
  s = s.replace(/[\s'’]/g, ' ');
  // Which punctuation mark, if any, is the decimal separator.
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let decimal: '.' | ',' | null = null;
  if (lastDot >= 0 && lastComma >= 0) decimal = lastDot > lastComma ? '.' : ',';
  else if (lastDot >= 0 || lastComma >= 0) {
    const mark = lastDot >= 0 ? '.' : ',';
    const after = s.length - s.lastIndexOf(mark) - 1;
    if (s.split(mark).length - 1 > 1) decimal = null;            // "1,234,567": several, so thousands
    else if (after <= digits && after > 0) decimal = mark;       // "12,50"
    else if (after === 3) decimal = null;                        // "1,234" in euros, "1,500" in yen
    else return null;
  }
  let intPart = s;
  let frac = '';
  if (decimal) {
    const at = s.lastIndexOf(decimal);
    intPart = s.slice(0, at);
    frac = s.slice(at + 1);
    if (!/^\d+$/.test(frac) || frac.length > digits) return null;
  }
  // The integer part: plain digits, or groups of three after a first group of one to three.
  const groups = intPart.trim() === '' && frac ? ['0'] : intPart.trim().split(/[ .,]/);
  if (groups.some((g) => !/^\d+$/.test(g))) return null;
  if (groups.length > 1 && (groups[0].length > 3 || groups.slice(1).some((g) => g.length !== 3))) return null;
  const whole = groups.join('').replace(/^0+(?=\d)/, '');
  if (whole.length > MAX_INT_DIGITS) return null;
  const minor = Number(whole) * 10 ** digits + Number(frac.padEnd(digits, '0') || '0');
  return Number.isSafeInteger(minor) && minor <= MAX_AMOUNT ? minor : null;
}

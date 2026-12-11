// Pure rules of the Organisation tab: grouping, quick-add, todo order, and money written for the language.
// Amounts are integer minor units (cents); the digits a currency has come from `Intl` (server/src/budget.ts).
import { BOOKING_TYPES, minorDigits, parseAmount } from '../../server/src/budget.ts';
import type { Lang } from './i18n.ts';
import { move } from './reorder.ts';
import type { Booking, BookingType, Todo } from './types.ts';

const loc = (lang: Lang) => (lang === 'fr' ? 'fr-FR' : 'en-GB');

/** Bookings by type in the fixed order (lodging, transport, activity, other); inside one, by start date, undated last. */
export function groupBookings(bookings: Booking[]): { type: BookingType; items: Booking[] }[] {
  const byDate = (a: Booking, b: Booking) => {
    if (!a.startDate !== !b.startDate) return a.startDate ? -1 : 1;
    if (a.startDate && b.startDate && a.startDate !== b.startDate) return a.startDate < b.startDate ? -1 : 1;
    return a.id - b.id;
  };
  return BOOKING_TYPES
    .map((type) => ({ type, items: bookings.filter((b) => b.type === type).sort(byDate) }))
    .filter((g) => g.items.length > 0);
}

/**
 * A quick-add line read as a label and an amount: "Train Lyon-Paris 45" → "Train Lyon-Paris", 45,00.
 * Only the last word, standing apart after a space, is taken as the price (with the currency's sign or code beside it,
 * "15 €"); a label must remain. An amount typed in its own field (`typed`) wins: the line is then all label.
 */
export function quickAdd(input: string, currency: string, typed = ''): { label: string; amount: number | null } {
  const words = input.trim().split(/\s+/).filter(Boolean);
  if (typed.trim()) return { label: words.join(' '), amount: parseAmount(typed, currency) };
  const mark = (w: string) => /^\p{Sc}+$/u.test(w) || w.toUpperCase() === currency.toUpperCase();
  const k = words.length > 2 && mark(words.at(-1)!) ? 2 : 1;
  if (words.length > k && /\d/.test(words.at(-k)!)) {
    const amount = parseAmount(words.slice(-k).join(' '), currency);
    if (amount !== null) return { label: words.slice(0, -k).join(' '), amount };
  }
  return { label: words.join(' '), amount: null };
}

/** Todos as shown: those left to do in their order, then the done ones in theirs. */
export const todoOrder = <T extends Todo>(todos: T[]): T[] => [...todos.filter((t) => !t.done), ...todos.filter((t) => t.done)];

/**
 * The todo list once the row at `from` is moved to `to`, done ones kept last; `null` when nothing would change
 * (same place, out of bounds, or a row pushed back into its own part).
 */
export function moveTodo<T extends Todo>(todos: T[], from: number, to: number): T[] | null {
  const next = todoOrder(move(todos, from, to));
  return next.every((x, i) => x === todos[i]) ? null : next;
}

/** Amounts to show as examples when one does not read: "1500" and "1500,50" (none with decimals in yen). */
export function amountExamples(currency: string, lang: Lang): string[] {
  const d = minorDigits(currency);
  const round = String(1500);
  return d ? [round, `${round}${lang === 'fr' ? ',' : '.'}${'50'.padEnd(d, '0')}`] : [round];
}

/** Going from one currency to the other rounds the amounts (fewer decimals: 12,50 € → ¥13). */
export const fewerDecimals = (from: string, to: string) => minorDigits(to) < minorDigits(from);

const major = (minor: number, currency: string) => minor / 10 ** minorDigits(currency);

/** "1 163,50 €" / "€1,163.50"; `whole`: no ",00" on a round amount ("320 €"). */
export function money(minor: number, currency: string, lang: Lang, whole = false): string {
  return new Intl.NumberFormat(loc(lang), { style: 'currency', currency, trailingZeroDisplay: whole ? 'stripIfInteger' : 'auto' }).format(major(minor, currency));
}

/**
 * The number a money field shows: the language's decimal mark and no sign; no grouping while it is edited
 * ("1163,50"), grouped when it is only read (`grouped`: "1 163,50"). `parseAmount` reads both back.
 */
export function amountDraft(minor: number | null, currency: string, lang: Lang, grouped = false): string {
  if (minor === null) return '';
  const d = minorDigits(currency);
  return new Intl.NumberFormat(loc(lang), { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: grouped }).format(major(minor, currency));
}

/** The currency's sign in the language, and whether it is written before the number. */
export function moneyAffix(currency: string, lang: Lang): { symbol: string; before: boolean } {
  const parts = new Intl.NumberFormat(loc(lang), { style: 'currency', currency }).formatToParts(1);
  const at = parts.findIndex((p) => p.type === 'currency');
  return { symbol: parts[at]?.value ?? currency, before: at < parts.findIndex((p) => p.type === 'integer') };
}

/** Where the trip stands against its budget, in words (never by colour alone); `null` without a budget. */
export function budgetSentence(remaining: number | null, currency: string, lang: Lang): string | null {
  if (remaining === null) return null;
  if (remaining === 0) return lang === 'fr' ? 'Pile dans le budget' : 'Right on budget';
  const amount = money(Math.abs(remaining), currency, lang, true);
  if (remaining > 0) return lang === 'fr' ? `${amount} sous le budget` : `${amount} under budget`;
  return lang === 'fr' ? `${amount} au-dessus du budget` : `${amount} over budget`;
}

const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100_000) / 1000 : 0);

/**
 * The budget bar, in % of its width: the paid part, then the unpaid part, and the budget's mark. The width stands for
 * the budget, or for the total when it is larger: over budget, the bar runs past the mark.
 */
export function barOf({ total, paid, budget }: { total: number; paid: number; budget: number | null }): { paid: number; unpaid: number; mark: number | null; over: boolean } {
  const scale = Math.max(budget ?? 0, total);
  const mark = budget === null ? null : scale ? pct(budget, scale) : 100;
  return { paid: pct(paid, scale), unpaid: pct(total - paid, scale), mark, over: budget !== null && total > budget };
}

/** The currencies most trips use, offered first. */
export const COMMON_CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD'] as const;

type Choice = { code: string; name: string };
/** The currency picker's options: the common ones first, then all the others by name, named in the language. */
export function currencyChoices(lang: Lang): { common: Choice[]; others: Choice[] } {
  const names = new Intl.DisplayNames(loc(lang), { type: 'currency' });
  const of = (code: string): Choice => ({ code, name: names.of(code) ?? code });
  const common = COMMON_CURRENCIES.map(of);
  const others = Intl.supportedValuesOf('currency')
    .filter((c) => !(COMMON_CURRENCIES as readonly string[]).includes(c))
    .map(of)
    .sort((a, b) => a.name.localeCompare(b.name, loc(lang)));
  return { common, others };
}

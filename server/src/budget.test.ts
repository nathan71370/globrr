import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_AMOUNT, convertMinor, minorDigits, parseAmount, totalsOf, withCurrency } from './budget.ts';
import type { Booking, Expense } from './types.ts';

const booking = (o: Partial<Booking>): Booking => ({ id: 1, stepId: null, type: 'other', title: 'B', url: null, startDate: null, endDate: null, price: null, paid: false, note: '', ...o });
const expense = (o: Partial<Expense>): Expense => ({ id: 1, label: 'E', category: 'other', amount: 0, paid: false, ...o });

test('minorDigits comes from Intl', () => {
  assert.equal(minorDigits('EUR'), 2);
  assert.equal(minorDigits('USD'), 2);
  assert.equal(minorDigits('JPY'), 0);
  assert.equal(minorDigits('KWD'), 3);
  assert.equal(minorDigits('not a currency'), 2);   // unknown: the common case
});

test('parseAmount: the ways people type money', () => {
  const cases: [string, number][] = [
    ['12,50', 1250], ['12.5', 1250], ['12.50', 1250], ['12', 1200], ['0', 0], ['0,00', 0],
    ['1 234,56', 123456], ['1\u00a0234,56', 123456], ['1\u202f234,56', 123456], ['1,234.56', 123456], ['1.234,56', 123456],
    ['1 234', 123400], ['1\u00a0234', 123400], ['1\u202f234', 123400], ['1,234,567', 123456700], ['1.234.567', 123456700], ['1 234 567,89', 123456789], ["1'234.50", 123450],
    [' 45 ', 4500], [',5', 50], ['0,50', 50], ['0.5', 50], ['45 €', 4500], ['€45', 4500], ['€ 45', 4500], ['45 EUR', 4500], ['45 eur', 4500], ['999999999,99', 99999999999],
  ];
  for (const [input, want] of cases) assert.equal(parseAmount(input, 'EUR'), want, JSON.stringify(input));
});

test('parseAmount refuses what is not an amount, never NaN', () => {
  for (const input of ['', '   ', '-5', '-0,50', '+5', '1e3', '1E3', 'abc', '12,345,67', '1.2.3,4', '12,', '12.', '1,2345', '1234567890', '1 2345', '12 34', 'NaN', 'Infinity', '0x10', '5 USD', '€', '1,234,56.7',
    // A lone separator before exactly three digits is ambiguous in a two-decimal currency: refused, never guessed.
    '0,500', '12,345', '1.000', '1,234', '1.234', '0.500',
    // Grouped thousands start with one to three digits, not with a zero.
    '0,123,456', '01 234', '0 234', '0.234.567,50', '1234 567', '1234,567,890',
    // Only the trip currency's own sign or code.
    '45 $', '$45', '£5', '¥1500', '5 CHF', '12 USD'])
    assert.equal(parseAmount(input, 'EUR'), null, JSON.stringify(input));
});

test('parseAmount follows the currency: no decimals in yen, three in dinar', () => {
  assert.equal(parseAmount('1500', 'JPY'), 1500);
  assert.equal(parseAmount('1,500', 'JPY'), 1500);
  assert.equal(parseAmount('1 500', 'JPY'), 1500);
  assert.equal(parseAmount('15.5', 'JPY'), null);
  assert.equal(parseAmount('¥1500', 'JPY'), 1500);
  assert.equal(parseAmount('1500 JPY', 'JPY'), 1500);
  assert.equal(parseAmount('1.000', 'JPY'), 1000);     // no decimals: three digits after a lone mark are thousands
  assert.equal(parseAmount('0,500', 'JPY'), null);
  assert.equal(parseAmount('1,250', 'KWD'), 1250);    // decimal comma: 1.250 KWD
  assert.equal(parseAmount('0,500', 'KWD'), 500);
  assert.equal(parseAmount('1,234,567', 'KWD'), 1234567000);
  assert.equal(parseAmount('1.5', 'KWD'), 1500);
  assert.equal(parseAmount('2', 'KWD'), 2000);
  assert.equal(parseAmount('$12', 'USD'), 1200);
  assert.equal(parseAmount('12 $US', 'USD'), 1200);
  assert.equal(parseAmount('CHF 12.50', 'CHF'), 1250);
  assert.equal(parseAmount('€12', 'USD'), null);
});

test('parseAmount stays within the largest amount', () => {
  assert.equal(parseAmount('999999999', 'EUR'), 99999999900);
  assert.equal(parseAmount('1000000000', 'EUR'), null);
  assert.ok(99999999999 <= MAX_AMOUNT);
  assert.ok(Number.isSafeInteger(MAX_AMOUNT * 1000));   // a thousand items at the largest amount still add up exactly
});

test('totalsOf: bookings and expenses add up, paid and remaining, by category', () => {
  const t = totalsOf({
    budgetPlanned: 200000,
    bookings: [
      booking({ type: 'lodging', price: 45000, paid: true }),
      booking({ type: 'transport', price: 12050 }),
      booking({ type: 'activity', price: null, paid: true }),   // no price: counts for nothing
      booking({ type: 'other', price: 1 }),
    ],
    expenses: [
      expense({ category: 'food', amount: 3333, paid: true }),
      expense({ category: 'lodging', amount: 1000 }),
      expense({ category: 'activity', amount: 0, paid: true }),
    ],
  });
  assert.deepEqual(t, {
    total: 45000 + 12050 + 1 + 3333 + 1000,
    paid: 45000 + 3333,
    toPay: 12050 + 1 + 1000,
    remaining: 200000 - (45000 + 12050 + 1 + 3333 + 1000),
    byCategory: { lodging: 46000, transport: 12050, food: 3333, activity: 0, other: 1 },
  });
});

test('totalsOf: no budget means no remaining; over budget is negative; empty is all zeros', () => {
  assert.equal(totalsOf({ budgetPlanned: null, bookings: [booking({ price: 5 })], expenses: [] }).remaining, null);
  assert.equal(totalsOf({ budgetPlanned: 100, bookings: [], expenses: [expense({ amount: 145 })] }).remaining, -45);
  assert.equal(totalsOf({ budgetPlanned: 0, bookings: [], expenses: [] }).remaining, 0);
  assert.deepEqual(totalsOf({ budgetPlanned: null, bookings: [], expenses: [] }), { total: 0, paid: 0, toPay: 0, remaining: null, byCategory: { lodging: 0, transport: 0, food: 0, activity: 0, other: 0 } });
});

test('totalsOf is exact on many small amounts (integers, no float drift)', () => {
  const expenses = Array.from({ length: 1000 }, (_, i) => expense({ id: i, amount: 10, paid: i % 2 === 0 }));   // 0.10 each
  const t = totalsOf({ budgetPlanned: null, bookings: [], expenses });
  assert.equal(t.total, 10000);
  assert.equal(t.paid, 5000);
  assert.ok(Number.isInteger(t.total));
});

test('convertMinor keeps the number when the currency changes, rounding half up to fewer decimals', () => {
  assert.equal(convertMinor(1250, 'EUR', 'USD'), 1250);
  assert.equal(convertMinor(1250, 'EUR', 'JPY'), 13);     // 12,50 → 13
  assert.equal(convertMinor(1249, 'EUR', 'JPY'), 12);
  assert.equal(convertMinor(1200, 'EUR', 'JPY'), 12);
  assert.equal(convertMinor(0, 'EUR', 'JPY'), 0);
  assert.equal(convertMinor(13, 'JPY', 'EUR'), 1300);
  assert.equal(convertMinor(1250, 'EUR', 'KWD'), 12500);
  assert.equal(convertMinor(12345, 'KWD', 'EUR'), 1235);  // 12,345 → 12,35
  assert.equal(convertMinor(12344, 'KWD', 'EUR'), 1234);
  assert.equal(convertMinor(12500, 'KWD', 'JPY'), 13);
});

test('withCurrency moves every amount of an organizer to the new currency, and is a no-op on the same one', () => {
  const o = { tripId: 1, currency: 'EUR', budgetPlanned: 100050, notePrivate: 'n', bookings: [booking({ price: 45050 }), booking({ price: null })], expenses: [expense({ amount: 1249 })], todos: [] };
  const y = withCurrency(o, 'JPY');
  assert.deepEqual([y.currency, y.budgetPlanned, y.bookings.map((b) => b.price), y.expenses.map((e) => e.amount), y.notePrivate], ['JPY', 1001, [451, null], [12], 'n']);
  assert.equal(withCurrency(o, 'EUR'), o);
  assert.equal(withCurrency({ ...o, budgetPlanned: null }, 'KWD').budgetPlanned, null);
});

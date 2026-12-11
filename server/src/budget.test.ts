import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_AMOUNT, minorDigits, parseAmount, totalsOf } from './budget.ts';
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
    ['1 234,56', 123456], ['1 234,56', 123456], ['1 234,56', 123456], ['1,234.56', 123456], ['1.234,56', 123456],
    ['1,234', 123400], ['1.234', 123400], ['1 234', 123400], ['1,234,567', 123456700], ["1'234.50", 123450],
    [' 45 ', 4500], ['12,505', 1250500], [',5', 50], ['45 €', 4500], ['€45', 4500], ['45 EUR', 4500], ['999999999,99', 99999999999],
  ];
  for (const [input, want] of cases) assert.equal(parseAmount(input, 'EUR'), want, input);
});

test('parseAmount refuses what is not an amount, never NaN', () => {
  for (const input of ['', '   ', '-5', '-0,50', '+5', '1e3', '1E3', 'abc', '12,345,67', '1.2.3,4', '12,', '12.', '1,2345', '1234567890', '1 2345', '12 34', 'NaN', 'Infinity', '0x10', '5 USD', '€', '1,234,56.7'])
    assert.equal(parseAmount(input, 'EUR'), null, JSON.stringify(input));
});

test('parseAmount follows the currency: no decimals in yen, three in dinar', () => {
  assert.equal(parseAmount('1500', 'JPY'), 1500);
  assert.equal(parseAmount('1,500', 'JPY'), 1500);
  assert.equal(parseAmount('1 500', 'JPY'), 1500);
  assert.equal(parseAmount('15.5', 'JPY'), null);
  assert.equal(parseAmount('¥1500', 'JPY'), 1500);
  assert.equal(parseAmount('1,250', 'KWD'), 1250);    // decimal comma: 1.250 KWD
  assert.equal(parseAmount('1.5', 'KWD'), 1500);
  assert.equal(parseAmount('2', 'KWD'), 2000);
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

import { describe, expect, test } from 'vitest';
import { amountDraft, amountExamples, barOf, budgetSentence, currencyChoices, fewerDecimals, groupBookings, money, moneyAffix, moveTodo, quickAdd, todoOrder } from './organizer.ts';
import { parseAmount } from '../../server/src/budget.ts';
import type { Booking, Todo } from './types.ts';

const nb = (s: string | null) => s!.replace(/[  ]/g, ' ');

const booking = (id: number, type: Booking['type'], startDate: string | null = null): Booking =>
  ({ id, stepId: null, type, title: `B${id}`, url: null, startDate, endDate: null, price: null, paid: false, note: '' });

describe('groupBookings', () => {
  test('groups in the fixed order, leaving out empty groups', () => {
    const groups = groupBookings([booking(1, 'other'), booking(2, 'activity'), booking(3, 'lodging')]);
    expect(groups.map((g) => g.type)).toEqual(['lodging', 'activity', 'other']);
  });
  test('inside a group: by start date, undated last, then by id', () => {
    const groups = groupBookings([booking(4, 'transport'), booking(2, 'transport', '2027-03-10'), booking(3, 'transport', '2027-03-02'), booking(1, 'transport')]);
    expect(groups[0].items.map((b) => b.id)).toEqual([3, 2, 1, 4]);
  });
  test('nothing: no group', () => {
    expect(groupBookings([])).toEqual([]);
  });
});

describe('quickAdd', () => {
  test('a last token that is an amount becomes the amount', () => {
    expect(quickAdd('Train Lyon-Paris 45', 'EUR')).toEqual({ label: 'Train Lyon-Paris', amount: 4500 });
    expect(quickAdd('Dîner 23,50', 'EUR')).toEqual({ label: 'Dîner', amount: 2350 });
    expect(quickAdd('Taxi 12.5', 'USD')).toEqual({ label: 'Taxi', amount: 1250 });
  });
  test('a currency sign or the trip’s code goes with the amount', () => {
    expect(quickAdd('Musée 15 €', 'EUR')).toEqual({ label: 'Musée', amount: 1500 });
    expect(quickAdd('Musée €15', 'EUR')).toEqual({ label: 'Musée', amount: 1500 });
    expect(quickAdd('Ramen 1200 JPY', 'JPY')).toEqual({ label: 'Ramen', amount: 1200 });
  });
  test('only the last token is read: spaces split words, the preview shows what is taken', () => {
    expect(quickAdd('Musée 3 15', 'EUR')).toEqual({ label: 'Musée 3', amount: 1500 });
    expect(quickAdd('Vol 1 234,56', 'EUR')).toEqual({ label: 'Vol 1', amount: 23456 });
  });
  test('an amount must stand apart: glued to a word it is part of the label', () => {
    expect(quickAdd('Taxi18', 'EUR')).toEqual({ label: 'Taxi18', amount: null });
    expect(quickAdd('A7 toll', 'EUR')).toEqual({ label: 'A7 toll', amount: null });
  });
  test('no amount at the end: all label', () => {
    expect(quickAdd('Croissants', 'EUR')).toEqual({ label: 'Croissants', amount: null });
    expect(quickAdd('Taxi -5', 'EUR')).toEqual({ label: 'Taxi -5', amount: null });
    expect(quickAdd('Taxi 1e3', 'EUR')).toEqual({ label: 'Taxi 1e3', amount: null });
    // ambiguous in euros: 1 500 or 1,5? not taken
    expect(quickAdd('Hotel 1,500', 'EUR')).toEqual({ label: 'Hotel 1,500', amount: null });
    expect(quickAdd('Prix €', 'EUR')).toEqual({ label: 'Prix €', amount: null });
  });
  test('an amount alone stays the label (a label is needed)', () => {
    expect(quickAdd('45', 'EUR')).toEqual({ label: '45', amount: null });
    expect(quickAdd('45 €', 'EUR')).toEqual({ label: '45 €', amount: null });
  });
  test('an amount typed in its own field wins: the label is kept whole', () => {
    expect(quickAdd('Bus 42 to the coast', 'EUR', '8')).toEqual({ label: 'Bus 42 to the coast', amount: 800 });
    expect(quickAdd('Taxi 18', 'EUR', '20,50')).toEqual({ label: 'Taxi 18', amount: 2050 });
    expect(quickAdd('Taxi 18', 'EUR', 'abc')).toEqual({ label: 'Taxi 18', amount: null });
  });
  test('trims and collapses spaces', () => {
    expect(quickAdd('  Bus   de nuit   8 ', 'EUR')).toEqual({ label: 'Bus de nuit', amount: 800 });
    expect(quickAdd('   ', 'EUR')).toEqual({ label: '', amount: null });
  });
});

describe('moveTodo', () => {
  const todo = (id: number, done = false): Todo => ({ id, label: `T${id}`, done });
  const ids = (l: Todo[] | null) => l && l.map((t) => t.id);
  test('moves a row and keeps done ones last', () => {
    expect(ids(moveTodo([todo(1), todo(2), todo(3, true)], 0, 1))).toEqual([2, 1, 3]);
    expect(ids(moveTodo([todo(1), todo(2), todo(3, true)], 0, 2))).toEqual([2, 1, 3]);
  });
  test('null when nothing changes: same place, out of bounds, or pushed back to its own part', () => {
    const l = [todo(1), todo(2, true), todo(3, true)];
    expect(moveTodo(l, 1, 1)).toBeNull();
    expect(moveTodo(l, 0, -1)).toBeNull();
    expect(moveTodo(l, 2, 3)).toBeNull();
    expect(moveTodo(l, 0, 1)).toBeNull();
    expect(moveTodo(l, 1, 0)).toBeNull();
  });
});

describe('amountExamples', () => {
  test('a round amount and one with its decimals, as the language writes them', () => {
    expect(amountExamples('EUR', 'fr')).toEqual(['1500', '1500,50']);
    expect(amountExamples('EUR', 'en')).toEqual(['1500', '1500.50']);
    expect(amountExamples('JPY', 'fr')).toEqual(['1500']);
    expect(amountExamples('KWD', 'en')).toEqual(['1500', '1500.500']);
  });
  test('every example reads back', () => {
    for (const [c, l] of [['EUR', 'fr'], ['USD', 'en'], ['JPY', 'en'], ['KWD', 'fr']] as const) {
      for (const e of amountExamples(c, l)) expect(parseAmount(e, c)).not.toBeNull();
    }
  });
});

describe('fewerDecimals', () => {
  test('true only when the new currency writes fewer decimals', () => {
    expect(fewerDecimals('EUR', 'JPY')).toBe(true);
    expect(fewerDecimals('KWD', 'EUR')).toBe(true);
    expect(fewerDecimals('JPY', 'EUR')).toBe(false);
    expect(fewerDecimals('EUR', 'USD')).toBe(false);
  });
});

describe('todoOrder', () => {
  const todo = (id: number, done = false): Todo => ({ id, label: `T${id}`, done });
  test('done items go last, each part in its own order', () => {
    expect(todoOrder([todo(1, true), todo(2), todo(3, true), todo(4)]).map((t) => t.id)).toEqual([2, 4, 1, 3]);
  });
  test('keeps an already ordered list as is', () => {
    const list = [todo(1), todo(2, true)];
    expect(todoOrder(list).map((t) => t.id)).toEqual([1, 2]);
  });
});

describe('money', () => {
  test('minor units in the language and the currency', () => {
    expect(nb(money(116350, 'EUR', 'fr'))).toBe('1 163,50 €');
    expect(money(116350, 'EUR', 'en')).toBe('€1,163.50');
    expect(nb(money(4500, 'USD', 'fr'))).toBe('45,00 $US');
    expect(money(4500, 'USD', 'en')).toBe('US$45.00');
  });
  test('currencies without decimals', () => {
    expect(money(12000, 'JPY', 'en')).toBe('JP¥12,000');
    expect(nb(money(12000, 'JPY', 'fr'))).toBe('12 000 JPY');
  });
  test('whole: no ",00" for round amounts', () => {
    expect(nb(money(32000, 'EUR', 'fr', true))).toBe('320 €');
    expect(nb(money(32050, 'EUR', 'fr', true))).toBe('320,50 €');
  });
  test('three decimals', () => {
    expect(nb(money(1250, 'KWD', 'en'))).toBe('KWD 1.250');
  });
});

describe('amountDraft', () => {
  test('what a money field shows to edit: no sign, no grouping', () => {
    expect(amountDraft(116350, 'EUR', 'fr')).toBe('1163,50');
    expect(amountDraft(116350, 'EUR', 'en')).toBe('1163.50');
    expect(amountDraft(12000, 'JPY', 'fr')).toBe('12000');
    expect(amountDraft(null, 'EUR', 'fr')).toBe('');
  });
  test('grouped when only read, and still read back the same', () => {
    expect(nb(amountDraft(14170, 'JPY', 'fr', true))).toBe('14 170');
    expect(amountDraft(116350, 'EUR', 'en', true)).toBe('1,163.50');
    for (const lang of ['fr', 'en'] as const) expect(parseAmount(amountDraft(116350, 'EUR', lang, true), 'EUR')).toBe(116350);
  });
});

describe('moneyAffix', () => {
  test('the sign, and which side of the number it goes', () => {
    expect(moneyAffix('EUR', 'fr')).toEqual({ symbol: '€', before: false });
    expect(moneyAffix('EUR', 'en')).toEqual({ symbol: '€', before: true });
    expect(moneyAffix('JPY', 'en')).toEqual({ symbol: 'JP¥', before: true });
  });
});

describe('budgetSentence', () => {
  test('under budget', () => {
    expect(nb(budgetSentence(32000, 'EUR', 'fr'))).toBe('320 € sous le budget');
    expect(budgetSentence(32000, 'EUR', 'en')).toBe('€320 under budget');
  });
  test('over budget, said in words', () => {
    expect(nb(budgetSentence(-4500, 'EUR', 'fr'))).toBe('45 € au-dessus du budget');
    expect(budgetSentence(-4550, 'EUR', 'en')).toBe('€45.50 over budget');
  });
  test('exactly on budget', () => {
    expect(budgetSentence(0, 'EUR', 'fr')).toBe('Pile dans le budget');
    expect(budgetSentence(0, 'EUR', 'en')).toBe('Right on budget');
  });
  test('no budget: nothing to say', () => {
    expect(budgetSentence(null, 'EUR', 'fr')).toBeNull();
  });
});

describe('barOf', () => {
  test('under budget: paid and unpaid parts of the budget, mark at the end', () => {
    expect(barOf({ total: 1000, paid: 250, budget: 2000 })).toEqual({ paid: 12.5, unpaid: 37.5, mark: 100, over: false });
  });
  test('over budget: the bar runs past the mark', () => {
    expect(barOf({ total: 2500, paid: 500, budget: 2000 })).toEqual({ paid: 20, unpaid: 80, mark: 80, over: true });
  });
  test('no budget: the whole bar is the total', () => {
    expect(barOf({ total: 400, paid: 100, budget: null })).toEqual({ paid: 25, unpaid: 75, mark: null, over: false });
  });
  test('nothing spent, or a zero budget', () => {
    expect(barOf({ total: 0, paid: 0, budget: null })).toEqual({ paid: 0, unpaid: 0, mark: null, over: false });
    expect(barOf({ total: 0, paid: 0, budget: 2000 })).toEqual({ paid: 0, unpaid: 0, mark: 100, over: false });
    expect(barOf({ total: 500, paid: 0, budget: 0 })).toEqual({ paid: 0, unpaid: 100, mark: 0, over: true });
  });
});

describe('currencyChoices', () => {
  test('the common ones first, then every other, by name', () => {
    const { common, others } = currencyChoices('en');
    expect(common.map((c) => c.code)).toEqual(['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD']);
    expect(common[0].name).toBe('Euro');
    expect(others.length).toBeGreaterThan(100);
    expect(others.some((c) => c.code === 'EUR')).toBe(false);
    const names = others.map((c) => c.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
  });
  test('names in the language', () => {
    expect(currencyChoices('fr').common[1].name).toBe('dollar des États-Unis');
  });
});

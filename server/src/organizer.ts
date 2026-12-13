// The organizer: a trip's private planning data (budget, bookings, expenses, todos, private note).
// Every route here answers to the trip's owner only; anyone else gets the same 404 as for a trip that does not exist.
import type { Context, Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { body, type Ctx } from './app.ts';
import { viewerOf } from './auth.ts';
import { BOOKING_TYPES, EXPENSE_CATEGORIES, MAX_AMOUNT, convertMinor } from './budget.ts';
import { m, type Msg } from './i18n.ts';
import { atomically, bad, checkRange, date, guard, has, id, notFound, text } from './trips.ts';
import type { Booking, BookingType, Expense, ExpenseCategory, Organizer, SharedOrganizer, Todo } from './types.ts';

type Row = Record<string, any>;
const MAX_PRIVATE_NOTE = 5000;
const MAX_BOOKING_NOTE = 1000;
const MAX_URL = 500;
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

const bookingOf = (r: Row): Booking => ({ id: r.id, stepId: r.step_id ?? null, type: r.type, title: r.title, url: r.url ?? null, startDate: r.start_date ?? null, endDate: r.end_date ?? null, price: r.price ?? null, paid: !!r.paid, note: r.note });
const expenseOf = (r: Row): Expense => ({ id: r.id, label: r.label, category: r.category, amount: r.amount, paid: !!r.paid });
const todoOf = (r: Row): Todo => ({ id: r.id, label: r.label, done: !!r.done });

const bookingsOf = (db: DatabaseSync, tripId: number) => (db.prepare('SELECT * FROM bookings WHERE trip_id = ? ORDER BY (start_date IS NULL), start_date, id').all(tripId) as Row[]).map(bookingOf);
const todosOf = (db: DatabaseSync, tripId: number) => (db.prepare('SELECT * FROM todos WHERE trip_id = ? ORDER BY position, id').all(tripId) as Row[]).map(todoOf);

/** A trip's organizer; defaults (euros, no budget, empty note) until the owner sets them. */
export function organizerOf(db: DatabaseSync, tripId: number): Organizer {
  const plan = db.prepare('SELECT * FROM trip_plans WHERE trip_id = ?').get(tripId) as Row | undefined;
  return {
    tripId,
    currency: plan?.currency ?? 'EUR',
    budgetPlanned: plan?.budget_planned ?? null,
    notePrivate: plan?.note_private ?? '',
    shared: !!plan?.shared,
    bookings: bookingsOf(db, tripId),
    expenses: (db.prepare('SELECT * FROM expenses WHERE trip_id = ? ORDER BY id').all(tripId) as Row[]).map(expenseOf),
    todos: todosOf(db, tripId),
  };
}

const LABEL = m('Le libellé doit faire entre 1 et 120 caractères.', 'The label must be 1 to 120 characters long.');
const TITLE = m('Le titre doit faire entre 1 et 120 caractères.', 'The title must be 1 to 120 characters long.');

function amount(v: unknown, what: Msg): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > MAX_AMOUNT) bad(what);
  return v as number;
}
const AMOUNT = m('Le montant doit être un nombre positif ou nul, en centimes.', 'The amount must be zero or more, in cents.');
const PRICE = m('Le prix doit être un nombre positif ou nul, en centimes, ou vide.', 'The price must be zero or more, in cents, or empty.');
const BUDGET = m('Le budget doit être un nombre positif ou nul, en centimes, ou vide.', 'The budget must be zero or more, in cents, or empty.');
const nullableAmount = (v: unknown, what: Msg): number | null => (v === null ? null : amount(v, what));

function flag(v: unknown): boolean {
  if (typeof v !== 'boolean') bad(m('Valeur oui/non attendue.', 'A yes/no value is expected.'));
  return v as boolean;
}
function oneOf<T extends string>(v: unknown, values: readonly T[], what: Msg): T {
  if (typeof v !== 'string' || !(values as readonly string[]).includes(v)) bad(what);
  return v as T;
}
const TYPE = m('Type de réservation inconnu.', 'Unknown booking type.');
const CATEGORY = m('Catégorie de dépense inconnue.', 'Unknown expense category.');

function longText(v: unknown, max: number): string {
  if (typeof v !== 'string' || v.length > max) bad(m(`La note est trop longue (${max} caractères au plus).`, `The note is too long (${max} characters at most).`));
  return v as string;
}
/** A booking link, stored as the URL parser writes it: http(s) only, no user name or password, at most 500 characters; empty or null clears it. */
function link(v: unknown): string | null {
  if (v === null) return null;
  const s = typeof v === 'string' ? v.trim() : null;
  if (s === '') return null;
  let href: string | null = null;
  if (s !== null && /^https?:\/\/[^\s\p{Cc}]+$/iu.test(s)) {
    try {
      const u = new URL(s);
      if (u.hostname && !u.username && !u.password) href = u.href;
    } catch { /* not a URL */ }
  }
  if (href === null || href.length > MAX_URL) bad(m('Le lien doit être une adresse http:// ou https:// de 500 caractères au plus, sans identifiant.', 'The link must be an http:// or https:// address of at most 500 characters, without credentials.'));
  return href;
}
function currency(v: unknown): string {
  const code = typeof v === 'string' ? v.trim().toUpperCase() : '';
  if (!CURRENCIES.has(code)) bad(m('Devise inconnue (code ISO à trois lettres, par exemple EUR).', 'Unknown currency (three-letter ISO code, for example EUR).'));
  return code;
}

export function registerOrganizer(app: Hono, ctx: Ctx): void {
  const { db } = ctx;
  const me = (c: Context) => viewerOf(c).userId;
  /** The trip id if it is one of the viewer's trips. */
  const ownTrip = (c: Context): number | null => {
    const tid = id(c.req.param('id') ?? '');
    return db.prepare('SELECT id FROM trips WHERE id = ? AND user_id = ?').get(tid, me(c)) ? tid : null;
  };
  /** The row of `table` if it belongs to one of the viewer's trips. */
  const own = (c: Context, table: 'bookings' | 'expenses' | 'todos') =>
    db.prepare(`SELECT x.* FROM ${table} x JOIN trips t ON t.id = x.trip_id WHERE x.id = ? AND t.user_id = ?`).get(id(c.req.param('id') ?? ''), me(c)) as Row | undefined;
  /** A step id of this trip, or null. */
  const stepOfTrip = (v: unknown, tripId: number): number | null => {
    if (v === null) return null;
    if (!Number.isInteger(v) || !db.prepare('SELECT 1 FROM steps WHERE id = ? AND trip_id = ?').get(v as number, tripId)) bad(m('Cette étape n’appartient pas au voyage.', 'This step is not part of the trip.'));
    return v as number;
  };

  // Private answers: never kept by a browser or a proxy, whatever their status.
  const PRIVATE = /^\/api\/(?:trips\/[^/]+\/(?:organizer(?:\/shared)?|bookings|expenses|todos)(?:\/order)?|bookings\/[^/]+|expenses\/[^/]+|todos\/[^/]+)$/;
  app.use('/api/*', async (c, next) => {
    await next();
    if (PRIVATE.test(c.req.path)) c.res.headers.set('Cache-Control', 'private, no-store');
  });

  app.get('/api/trips/:id/organizer', (c) => {
    const tid = ownTrip(c);
    return tid === null ? notFound(c) : c.json({ organizer: organizerOf(db, tid) });
  });

  // The organizer opened by its owner to the members marked on the trip: budget, bookings and expenses, read-only.
  // Anyone else, or a trip not opened, gets the same 404 as for a trip that does not exist.
  app.get('/api/trips/:id/organizer/shared', (c) => {
    const tid = id(c.req.param('id') ?? '');
    const on = db.prepare('SELECT 1 FROM trip_members tm JOIN trip_plans p ON p.trip_id = tm.trip_id WHERE tm.trip_id = ? AND tm.user_id = ? AND p.shared = 1').get(tid, me(c));
    if (!on) return notFound(c);
    const o = organizerOf(db, tid);
    const shared: SharedOrganizer = { tripId: tid, currency: o.currency, budgetPlanned: o.budgetPlanned, bookings: o.bookings, expenses: o.expenses };
    return c.json({ shared });
  });

  // Every write reads its body first, then the current row: nothing it decides on is older than the request it answers.

  app.patch('/api/trips/:id/organizer', (c) => guard(c, async () => {
    const b = await body(c);
    const tid = ownTrip(c);
    if (tid === null) return notFound(c);
    const cur = organizerOf(db, tid);
    const nextCurrency = has(b, 'currency') ? currency(b.currency) : cur.currency;
    const notePrivate = has(b, 'notePrivate') ? longText(b.notePrivate, MAX_PRIVATE_NOTE) : cur.notePrivate;
    // A new currency keeps the numbers shown: amounts move to its decimals (a budget sent along is already in them).
    const rescale = (v: number) => {
      const out = convertMinor(v, cur.currency, nextCurrency);
      if (out > MAX_AMOUNT) bad(m('Un montant devient trop grand dans cette devise.', 'An amount becomes too large in this currency.'));
      return out;
    };
    const shared = has(b, 'shared') ? flag(b.shared) : cur.shared;
    const budget = has(b, 'budgetPlanned') ? nullableAmount(b.budgetPlanned, BUDGET) : cur.budgetPlanned === null ? null : rescale(cur.budgetPlanned);
    const prices = cur.bookings.filter((x) => x.price !== null).map((x) => [rescale(x.price!), x.id]);
    const spent = cur.expenses.map((x) => [rescale(x.amount), x.id]);
    atomically(db, () => {
      db.prepare(`INSERT INTO trip_plans (trip_id, currency, budget_planned, note_private, shared) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (trip_id) DO UPDATE SET currency = excluded.currency, budget_planned = excluded.budget_planned, note_private = excluded.note_private, shared = excluded.shared`)
        .run(tid, nextCurrency, budget, notePrivate, shared ? 1 : 0);
      if (nextCurrency === cur.currency) return;
      const price = db.prepare('UPDATE bookings SET price = ? WHERE id = ?');
      for (const [v, x] of prices) price.run(v, x);
      const spend = db.prepare('UPDATE expenses SET amount = ? WHERE id = ?');
      for (const [v, x] of spent) spend.run(v, x);
    });
    return c.json({ organizer: organizerOf(db, tid) });
  }));

  // Bookings.
  type BookingFields = { stepId: number | null; type: BookingType; title: string; url: string | null; startDate: string | null; endDate: string | null; price: number | null; paid: boolean; note: string };
  /** The booking after applying `b` to `cur` (only the keys sent); checked as a whole. */
  const bookingFields = (b: Record<string, unknown>, cur: BookingFields, tripId: number): BookingFields => {
    const f: BookingFields = {
      title: has(b, 'title') ? text(b.title, TITLE) : cur.title,
      type: has(b, 'type') ? oneOf(b.type, BOOKING_TYPES, TYPE) : cur.type,
      stepId: has(b, 'stepId') ? stepOfTrip(b.stepId, tripId) : cur.stepId,
      url: has(b, 'url') ? link(b.url) : cur.url,
      startDate: has(b, 'startDate') ? date(b.startDate) : cur.startDate,
      endDate: has(b, 'endDate') ? date(b.endDate) : cur.endDate,
      price: has(b, 'price') ? nullableAmount(b.price, PRICE) : cur.price,
      paid: has(b, 'paid') ? flag(b.paid) : cur.paid,
      note: has(b, 'note') ? longText(b.note, MAX_BOOKING_NOTE) : cur.note,
    };
    checkRange(f.startDate, f.endDate);
    return f;
  };
  const getBooking = (bid: number) => bookingOf(db.prepare('SELECT * FROM bookings WHERE id = ?').get(bid) as Row);

  app.post('/api/trips/:id/bookings', (c) => guard(c, async () => {
    const b = await body(c);
    const tid = ownTrip(c);
    if (tid === null) return notFound(c);
    if (!has(b, 'title')) b.title = '';
    const f = bookingFields(b, { stepId: null, type: 'other', title: '', url: null, startDate: null, endDate: null, price: null, paid: false, note: '' }, tid);
    const r = db.prepare('INSERT INTO bookings (trip_id, step_id, type, title, url, start_date, end_date, price, paid, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(tid, f.stepId, f.type, f.title, f.url, f.startDate, f.endDate, f.price, f.paid ? 1 : 0, f.note);
    return c.json({ booking: getBooking(Number(r.lastInsertRowid)) }, 201);
  }));

  app.patch('/api/bookings/:id', (c) => guard(c, async () => {
    const b = await body(c);
    const row = own(c, 'bookings');
    if (!row) return notFound(c);
    const f = bookingFields(b, bookingOf(row), row.trip_id);
    db.prepare('UPDATE bookings SET step_id = ?, type = ?, title = ?, url = ?, start_date = ?, end_date = ?, price = ?, paid = ?, note = ? WHERE id = ?')
      .run(f.stepId, f.type, f.title, f.url, f.startDate, f.endDate, f.price, f.paid ? 1 : 0, f.note, row.id);
    return c.json({ booking: getBooking(row.id) });
  }));

  // Expenses.
  type ExpenseFields = { label: string; category: ExpenseCategory; amount: number; paid: boolean };
  const expenseFields = (b: Record<string, unknown>, cur: ExpenseFields): ExpenseFields => ({
    label: has(b, 'label') ? text(b.label, LABEL) : cur.label,
    category: has(b, 'category') ? oneOf(b.category, EXPENSE_CATEGORIES, CATEGORY) : cur.category,
    amount: has(b, 'amount') ? amount(b.amount, AMOUNT) : cur.amount,
    paid: has(b, 'paid') ? flag(b.paid) : cur.paid,
  });
  const getExpense = (eid: number) => expenseOf(db.prepare('SELECT * FROM expenses WHERE id = ?').get(eid) as Row);

  app.post('/api/trips/:id/expenses', (c) => guard(c, async () => {
    const b = await body(c);
    const tid = ownTrip(c);
    if (tid === null) return notFound(c);
    const f = expenseFields({ label: '', amount: undefined, ...b }, { label: '', category: 'other', amount: 0, paid: false });
    const r = db.prepare('INSERT INTO expenses (trip_id, label, category, amount, paid) VALUES (?, ?, ?, ?, ?)').run(tid, f.label, f.category, f.amount, f.paid ? 1 : 0);
    return c.json({ expense: getExpense(Number(r.lastInsertRowid)) }, 201);
  }));

  app.patch('/api/expenses/:id', (c) => guard(c, async () => {
    const b = await body(c);
    const row = own(c, 'expenses');
    if (!row) return notFound(c);
    const f = expenseFields(b, expenseOf(row));
    db.prepare('UPDATE expenses SET label = ?, category = ?, amount = ?, paid = ? WHERE id = ?').run(f.label, f.category, f.amount, f.paid ? 1 : 0, row.id);
    return c.json({ expense: getExpense(row.id) });
  }));

  // Todos.
  const getTodo = (todoId: number) => todoOf(db.prepare('SELECT * FROM todos WHERE id = ?').get(todoId) as Row);

  app.post('/api/trips/:id/todos', (c) => guard(c, async () => {
    const b = await body(c);
    const tid = ownTrip(c);
    if (tid === null) return notFound(c);
    const label = text(b.label, LABEL);
    const r = atomically(db, () => {
      const pos = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM todos WHERE trip_id = ?').get(tid) as Row).p;
      return db.prepare('INSERT INTO todos (trip_id, position, label, done) VALUES (?, ?, ?, 0)').run(tid, pos, label);
    });
    return c.json({ todo: getTodo(Number(r.lastInsertRowid)) }, 201);
  }));

  app.patch('/api/todos/:id', (c) => guard(c, async () => {
    const b = await body(c);
    const row = own(c, 'todos');
    if (!row) return notFound(c);
    const label = has(b, 'label') ? text(b.label, LABEL) : row.label;
    const done = has(b, 'done') ? flag(b.done) : !!row.done;
    db.prepare('UPDATE todos SET label = ?, done = ? WHERE id = ?').run(label, done ? 1 : 0, row.id);
    return c.json({ todo: getTodo(row.id) });
  }));

  app.put('/api/trips/:id/todos/order', (c) => guard(c, async () => {
    const { ids } = await body(c);
    const tid = ownTrip(c);
    if (tid === null) return notFound(c);
    const have = (db.prepare('SELECT id FROM todos WHERE trip_id = ?').all(tid) as Row[]).map((r) => r.id as number).sort((a, b) => a - b);
    const want = Array.isArray(ids) && ids.every((x) => Number.isInteger(x)) ? [...(ids as number[])].sort((a, b) => a - b) : null;
    if (!want || want.length !== have.length || want.some((x, i) => x !== have[i])) bad(m('La liste doit contenir exactement les choses à faire du voyage.', 'The list must contain exactly the trip’s todos.'));
    const up = db.prepare('UPDATE todos SET position = ? WHERE id = ?');
    atomically(db, () => (ids as number[]).forEach((x, i) => up.run(i, x)));
    return c.json({ todos: todosOf(db, tid) });
  }));

  // Deletes: the owner's item goes, anyone else's is "not found".
  for (const table of ['bookings', 'expenses', 'todos'] as const) {
    app.delete(`/api/${table}/:id`, (c) => {
      const row = own(c, table);
      if (!row) return notFound(c);
      db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(row.id);
      return c.json({ ok: true });
    });
  }
}

// Small pieces shared by the organizer's lists.

export const Lock = ({ size = 13 }: { size?: number }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true"><rect x="3" y="7" width="10" height="7.5" rx="2" fill="currentColor" /><path d="M5.2 7V5.2a2.8 2.8 0 0 1 5.6 0V7" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
);
export const OpenOut = () => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M6.5 3.5h-3v9h9v-3M9 3h4v4M13 3 7.5 8.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
export const Cross = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m4.5 4.5 7 7m0-7-7 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
);
export const Plus = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
);
const Check = () => (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="m3.5 8.4 2.9 2.8 6-6.4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

/**
 * Paid or not, like the budget bar: a full disc once paid, a dashed ring while it is still to pay.
 * `label` names the item and the state ("Paid: Train"); `title` gives the word on hover.
 */
export function PaidToggle({ paid, label, title, onToggle }: { paid: boolean; label: string; title: string; onToggle(): void }) {
  return (
    <button type="button" className="paid" aria-pressed={paid} aria-label={label} title={title} onClick={onToggle}>
      <Check />
    </button>
  );
}

/** A todo's box. */
export function Tick({ done, label, onToggle }: { done: boolean; label: string; onToggle(): void }) {
  return (
    <label className="tick">
      <input type="checkbox" checked={done} aria-label={label} onChange={onToggle} />
      <span className="tick-box" aria-hidden="true"><Check /></span>
    </label>
  );
}

/**
 * A row was deleted: focus goes to the same control on the row now in its place (or the one before), else to
 * `fallback`, so the keyboard never falls back to the top of the page.
 */
export function refocusAfterDelete(list: HTMLElement | null, index: number, selector: string, fallback?: HTMLElement | null) {
  requestAnimationFrame(() => {
    const rows = list ? [...list.querySelectorAll<HTMLElement>(selector)] : [];
    (rows[Math.min(index, rows.length - 1)] ?? fallback)?.focus({ preventScroll: false });
  });
}

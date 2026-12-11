// Reordering a list by drag and drop (adapted from Ludorr's reorder.ts).

/** Moves the item at `from` to `to`; out of bounds, nothing moves. Returns a new list. */
export function move<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

/**
 * Where a dragged row lands. `mids` are the vertical middles of the rows as they were when the drag started,
 * `y` the dragged row's current middle: it takes the place of every neighbour whose middle it has passed.
 */
export function dropIndex(mids: number[], from: number, y: number): number {
  let to = from;
  while (to < mids.length - 1 && y > mids[to + 1]) to++;
  while (to > 0 && y < mids[to - 1]) to--;
  return to;
}

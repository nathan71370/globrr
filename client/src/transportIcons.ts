// The pictogram of each means of transport: one stroked path in a 16 × 16 box, drawn in the route list,
// the editor, and on the globe's lines.
import type { TransportMode } from './types.ts';

export const MODE_ICONS: Record<TransportMode, string> = {
  plane: 'M2 9.5 14 3l-2.5 11-3-4.5L2 9.5Zm6.5 0L14 3',
  train: 'M4.5 2.5h7a1.5 1.5 0 0 1 1.5 1.5v6a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2V4a1.5 1.5 0 0 1 1.5-1.5ZM3 7.5h10M5 14l1.2-2M11 14l-1.2-2',
  car: 'M2.5 11.5v-3l1.6-3.6A1.5 1.5 0 0 1 5.5 4h5a1.5 1.5 0 0 1 1.4.9l1.6 3.6v3M2.5 8.5h11M2.5 11.5h11M4 11.5V13M12 11.5V13',
  bus: 'M3.5 3.5A1.5 1.5 0 0 1 5 2h6a1.5 1.5 0 0 1 1.5 1.5v8h-9v-8ZM3.5 8h9M5 11.5V13.5M11 11.5V13.5',
  boat: 'M2 10.5h12l-1.8 3H3.8L2 10.5ZM8 10.5V2.5l4.5 6H8',
  walk: 'M8.5 3.2a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8ZM6 14.5l1.5-4-1.5-2 .8-3.2L9.5 6l1 2.2 2 .8M9 14.5l-.5-3.5',
};

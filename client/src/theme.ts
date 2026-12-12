// Light or dark theme (Inkrr): follows the device until the member chooses; the choice is kept on this device
// under `globrr-theme`. The Vite plugin sets it before the first paint.
import { createTheme, type Theme } from '@azrodorza/inkrr';
import { useTheme as useStoredTheme } from '@azrodorza/inkrr/react';

export type { Theme };
export const theme = createTheme('globrr');
export const useTheme = (): Theme => useStoredTheme(theme);

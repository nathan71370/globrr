import { describe, expect, test } from 'vitest';
import { createAppStore } from './store.ts';

describe('app store', () => {
  test('starts without an error', () => {
    expect(createAppStore().getState().error).toBeNull();
  });
  test('notify keeps the message until it is cleared', () => {
    const s = createAppStore();
    s.getState().notify('Could not save.');
    expect(s.getState().error).toBe('Could not save.');
    s.getState().clearError();
    expect(s.getState().error).toBeNull();
  });
  test('a newer message replaces the older one', () => {
    const s = createAppStore();
    s.getState().notify('first');
    s.getState().notify('second');
    expect(s.getState().error).toBe('second');
  });
});

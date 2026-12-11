import { describe, expect, test } from 'vitest';
import { parse } from './nav.ts';

describe('parse', () => {
  test('the globe is the default screen', () => {
    expect(parse('')).toEqual({ name: 'home' });
    expect(parse('#/')).toEqual({ name: 'home' });
    expect(parse('#/nowhere')).toEqual({ name: 'home' });
  });
  test('a trip by id', () => {
    expect(parse('#/trip/12')).toEqual({ name: 'trip', id: 12 });
  });
  test('a malformed trip id falls back to the globe', () => {
    expect(parse('#/trip/abc')).toEqual({ name: 'home' });
    expect(parse('#/trip/')).toEqual({ name: 'home' });
  });
  test('members and settings', () => {
    expect(parse('#/members')).toEqual({ name: 'members' });
    expect(parse('#/settings')).toEqual({ name: 'settings' });
  });
});

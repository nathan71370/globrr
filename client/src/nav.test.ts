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
  test('a trip opened on one of its steps', () => {
    expect(parse('#/trip/12?step=34')).toEqual({ name: 'trip', id: 12, step: 34 });
    expect(parse('#/trip/12?step=abc')).toEqual({ name: 'trip', id: 12 });
    expect(parse('#/trip/12/edit?step=34')).toEqual({ name: 'edit', id: 12 });
  });
  test('editing a trip', () => {
    expect(parse('#/trip/12/edit')).toEqual({ name: 'edit', id: 12 });
    expect(parse('#/trip/12/other')).toEqual({ name: 'trip', id: 12 });
  });
  test('a new trip', () => {
    expect(parse('#/new')).toEqual({ name: 'new' });
  });
  test('a malformed trip id falls back to the globe', () => {
    expect(parse('#/trip/abc')).toEqual({ name: 'home' });
    expect(parse('#/trip/')).toEqual({ name: 'home' });
    expect(parse('#/trip/abc/edit')).toEqual({ name: 'home' });
  });
  test('the wishlist and the draw (a query after the route is ignored)', () => {
    expect(parse('#/wishlist')).toEqual({ name: 'wishlist' });
    expect(parse('#/draw')).toEqual({ name: 'draw' });
    expect(parse('#/draw?force=VA')).toEqual({ name: 'draw' });
    expect(parse('#/trip/12?x=1')).toEqual({ name: 'trip', id: 12 });
  });
  test('the AI ideas', () => {
    expect(parse('#/ideas')).toEqual({ name: 'ideas' });
  });
  test('members and settings', () => {
    expect(parse('#/members')).toEqual({ name: 'members' });
    expect(parse('#/settings')).toEqual({ name: 'settings' });
  });
  test('the Immich import', () => {
    expect(parse('#/import')).toEqual({ name: 'import' });
    expect(parse('#/import/timeline')).toEqual({ name: 'timeline' });
  });
  test('a member profile and one of their trips', () => {
    expect(parse('#/u/2')).toEqual({ name: 'member', userId: 2 });
    expect(parse('#/u/2/trip/7')).toEqual({ name: 'memberTrip', userId: 2, id: 7 });
    expect(parse('#/u/2/trip/x')).toEqual({ name: 'member', userId: 2 });
    expect(parse('#/u/2/other')).toEqual({ name: 'member', userId: 2 });
  });
  test('a malformed member id falls back to the members list', () => {
    expect(parse('#/u/abc')).toEqual({ name: 'members' });
    expect(parse('#/u/')).toEqual({ name: 'members' });
  });
  test('the year in review, with or without a year', () => {
    expect(parse('#/recap')).toEqual({ name: 'recap', year: null });
    expect(parse('#/recap/2025')).toEqual({ name: 'recap', year: 2025 });
    expect(parse('#/recap/soon')).toEqual({ name: 'recap', year: null });
  });
});

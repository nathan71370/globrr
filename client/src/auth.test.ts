import { expect, test } from 'vitest';
import { authView, inviteFromHash, inviteLink, signInUrl, accountUrl } from './auth.ts';

test('the invitation link carries its token in the address, and it reads back', () => {
  const link = inviteLink('https://globe.example.com', 'abc-DEF_123');
  expect(link).toBe('https://globe.example.com/#/rejoindre/abc-DEF_123');
  expect(inviteFromHash(new URL(link).hash)).toBe('abc-DEF_123');
  expect(inviteFromHash('#/membres')).toBeNull();
  expect(inviteFromHash('#/rejoindre/')).toBeNull();
});

test('the screen shown depends on the server state and the link', () => {
  expect(authView({ mode: 'local', setup: true })).toBe('setup');
  expect(authView({ mode: 'local', setup: false })).toBe('login');
  expect(authView({ mode: 'local', setup: false, invite: { valid: true, pseudo: null } })).toBe('join');
  expect(authView({ mode: 'local', setup: false, invite: { valid: true, pseudo: 'Sacha' } })).toBe('reset');
  expect(authView({ mode: 'local', setup: false, invite: { valid: false, pseudo: null } })).toBe('deadLink');
  // empty database: the first account comes before any link
  expect(authView({ mode: 'local', setup: true, invite: { valid: false, pseudo: null } })).toBe('setup');
});

test('session over in oidc mode: the sign-in comes back to the screen one was on', () => {
  expect(signInUrl('/auth/login', { pathname: '/', search: '', hash: '#/membres/2' })).toBe('/auth/login?next=%2F%23%2Fmembres%2F2');
  expect(signInUrl('/auth/login', { pathname: '/', search: '', hash: '' })).toBe('/auth/login');
  // any other address is followed as it is
  expect(signInUrl('https://elsewhere.example/login', { pathname: '/', search: '', hash: '#/x' })).toBe('https://elsewhere.example/login');
});

test('the account link comes back to the screen one was on', () => {
  expect(accountUrl('/auth/account', { pathname: '/', search: '', hash: '#/settings' })).toBe('/auth/account?next=%2F%23%2Fsettings');
  expect(accountUrl('/auth/account', { pathname: '/', search: '', hash: '' })).toBe('/auth/account');
});

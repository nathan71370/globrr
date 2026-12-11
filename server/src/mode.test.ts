import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authModeFrom } from './mode.ts';

const prod = { NODE_ENV: 'production' };

test('AUTH_MODE: local by default, oidc as soon as an issuer is given', () => {
  assert.equal(authModeFrom({ ...prod }), 'local');
  assert.equal(authModeFrom({ ...prod, AUTH_MODE: '  ' }), 'local');
  assert.equal(authModeFrom({ ...prod, OIDC_ISSUER: 'https://id.example' }), 'oidc');
  assert.equal(authModeFrom({ ...prod, AUTH_MODE: 'local', OIDC_ISSUER: 'https://id.example' }), 'local');
  assert.equal(authModeFrom({ ...prod, AUTH_MODE: 'none' }), 'none');
  assert.equal(authModeFrom({ ...prod, AUTH_MODE: 'oidc' }), 'oidc');
});

test('an unknown AUTH_MODE is refused, including the retired sso', () => {
  assert.throws(() => authModeFrom({ ...prod, AUTH_MODE: 'sso' }), /local, none, oidc/);
  assert.throws(() => authModeFrom({ ...prod, AUTH_MODE: 'ldap' }), /local, none, oidc/);
});

test('DEV_USER picks the delegated mode in development, never in production', () => {
  assert.equal(authModeFrom({ NODE_ENV: 'development', DEV_USER: '1:Camille:admin' }), 'oidc');
  assert.equal(authModeFrom({ DEV_USER: '1:Camille:admin' }), 'oidc');
  assert.equal(authModeFrom({ ...prod, DEV_USER: '1:Camille:admin' }), 'local');
});

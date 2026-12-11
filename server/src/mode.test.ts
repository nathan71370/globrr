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

test('AUTH_MODE=sso is refused, saying what replaces it', () => {
  assert.throws(() => authModeFrom({ ...prod, AUTH_MODE: 'sso' }), (err: Error) => {
    assert.match(err.message, /AUTH_MODE=sso/);
    assert.match(err.message, /AUTH_MODE=oidc/);
    for (const name of ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'APP_URL']) assert.match(err.message, new RegExp(name));
    return true;
  });
});

test('an old sso setup without AUTH_MODE does not fall back to local accounts', () => {
  assert.throws(() => authModeFrom({ ...prod, AUTH_INTERNAL_URL: 'http://auth:3000' }), /AUTH_MODE=oidc/);
  // Once moved to OIDC, a leftover variable is harmless.
  assert.equal(authModeFrom({ ...prod, AUTH_INTERNAL_URL: 'http://auth:3000', OIDC_ISSUER: 'https://id.example' }), 'oidc');
  assert.equal(authModeFrom({ ...prod, AUTH_INTERNAL_URL: 'http://auth:3000', AUTH_MODE: 'local' }), 'local');
});

test('an unknown AUTH_MODE is refused', () => {
  assert.throws(() => authModeFrom({ ...prod, AUTH_MODE: 'ldap' }), /local, none, oidc/);
});

test('DEV_USER picks the delegated mode in development, never in production', () => {
  assert.equal(authModeFrom({ NODE_ENV: 'development', DEV_USER: '1:Camille:admin' }), 'oidc');
  assert.equal(authModeFrom({ DEV_USER: '1:Camille:admin' }), 'oidc');
  assert.equal(authModeFrom({ ...prod, DEV_USER: '1:Camille:admin' }), 'local');
});

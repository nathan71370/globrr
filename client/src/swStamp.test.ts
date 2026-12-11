import { expect, test } from 'vitest';
import { stampServiceWorker } from './swStamp.ts';

const sw = "const CACHE = 'globrr-__BUILD__';";

test('the cache name follows the build, whatever the order of the files', () => {
  const a = stampServiceWorker(sw, ['index-aaa.js', 'index-bbb.css']);
  expect(a).not.toContain('__BUILD__');
  expect(stampServiceWorker(sw, ['index-bbb.css', 'index-aaa.js'])).toBe(a);
  expect(stampServiceWorker(sw, ['index-ccc.js', 'index-bbb.css'])).not.toBe(a);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canCreate } from '../src/modules/institutions/hierarchy.js';

test('each level creates the level below', () => {
  assert.equal(canCreate('national', 'province'), true);
  assert.equal(canCreate('province', 'diocese'), true);
  assert.equal(canCreate('diocese', 'parish'), true);
});

test('levels cannot be skipped', () => {
  assert.equal(canCreate('national', 'parish'), false);
  assert.equal(canCreate('province', 'parish'), false);
  assert.equal(canCreate('national', 'diocese'), false);
});

test('an exempt jurisdiction sits under national', () => {
  assert.equal(canCreate('national', 'diocese', { exempt: true }), true);
});
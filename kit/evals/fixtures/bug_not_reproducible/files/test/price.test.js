import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPrice } from '../src/price.js';

test('formats euros', () => assert.equal(formatPrice(12.5), '12,50 €'));
test('empty price shows a dash', () => assert.equal(formatPrice(''), '—'));
test('null price shows a dash', () => assert.equal(formatPrice(null), '—'));

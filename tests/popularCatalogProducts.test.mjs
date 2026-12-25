import assert from 'node:assert/strict';
import test from 'node:test';
import { rankPopularCatalogProducts } from '../lib/popularCatalogProducts.mjs';

test('popular catalog ranking uses completed sales, then featured and newest products as tie-breakers', () => {
  const products = [
    { id: 1, name: 'Newest', created_at: '2026-12-24T00:00:00Z' },
    { id: 2, name: 'Featured', is_featured: true, created_at: '2026-12-22T00:00:00Z' },
    { id: 3, name: 'Best seller', created_at: '2026-12-20T00:00:00Z' },
    { id: 4, name: 'Featured tie', is_featured: true, created_at: '2026-12-23T00:00:00Z' }
  ];
  const orderItems = [
    { product_id: 3, quantity: 3 },
    { product_id: '3', quantity: '2' },
    { product_id: 2, quantity: 1 },
    { product_id: 4, quantity: 1 },
    { product_id: 1, quantity: null }
  ];

  assert.deepEqual(
    rankPopularCatalogProducts(products, orderItems).map(product => product.id),
    [3, 4, 2, 1]
  );
});

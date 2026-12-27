import assert from 'node:assert/strict';
import test from 'node:test';
import { getCatalogProductImageUrl, getCatalogProductIssues } from '../lib/catalogQuality.mjs';

const completeProduct = {
    id: 12,
    name: 'Sample Gin',
    category: 'gin',
    description: 'A botanical spirit.',
    image_url: 'https://storage.example/product.webp',
    images: [],
    price: 2500,
    cost_price: 1500,
    stock: 4
};

test('catalog audit identifies missing, broken, and genuinely low-resolution images', () => {
    assert.equal(getCatalogProductIssues({ ...completeProduct, image_url: null }, null)[0].code, 'missing-image');
    assert.equal(getCatalogProductIssues(completeProduct, { status: 'broken' })[0].code, 'broken-image');
    assert.equal(getCatalogProductIssues(completeProduct, { status: 'loaded', width: 800, height: 1600 })[0].code, 'low-resolution');
    assert.equal(getCatalogProductIssues(completeProduct, { status: 'loaded', width: 1200, height: 1200 }).length, 0);
});

test('catalog audit flags incomplete product data and invalid price or stock', () => {
    const issues = getCatalogProductIssues({
        ...completeProduct,
        name: '',
        category: '',
        description: '',
        price: 0,
        stock: -1,
        cost_price: 10
    });
    assert.deepEqual(issues.map(issue => issue.code), [
        'missing-name',
        'missing-category',
        'missing-description',
        'invalid-price',
        'invalid-stock',
        'cost-exceeds-price'
    ]);
});

test('catalog image audit falls back to the first non-empty gallery image', () => {
    const product = { ...completeProduct, image_url: null, images: ['', ' https://storage.example/gallery.webp '] };
    assert.equal(getCatalogProductImageUrl(product), 'https://storage.example/gallery.webp');
});

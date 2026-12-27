import assert from 'node:assert/strict';
import test from 'node:test';
import { InvalidProductImageError, validateProductImage } from '../lib/productImageValidation.mjs';
import { evaluateProductImageQuality } from '../lib/productImageQuality.mjs';

const imageSignatures = [
    ['image/jpeg', 'jpg', [0xff, 0xd8, 0xff, 0x00]],
    ['image/png', 'png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ['image/webp', 'webp', [...Buffer.from('RIFF'), 0x00, 0x00, 0x00, 0x00, ...Buffer.from('WEBP')]],
    ['image/avif', 'avif', [...Buffer.from('....ftypavif'), 0x00, 0x00, 0x00, 0x00]]
];

test('accepts supported product image signatures and returns matching extensions', () => {
    for (const [contentType, extension, signature] of imageSignatures) {
        assert.equal(validateProductImage(Buffer.from(signature), contentType), extension);
    }
});

test('rejects image data whose signature does not match its declared type', () => {
    for (const [contentType] of imageSignatures) {
        assert.throws(
            () => validateProductImage(Buffer.from('not an image'), contentType),
            InvalidProductImageError
        );
    }
});

test('rejects low-resolution photos instead of approving them by score', () => {
    const result = evaluateProductImageQuality(800, 600, 500_000);
    assert.equal(result.isApproved, false);
    assert.match(result.issues[0], /Minimum is 1200x1200px/);
});

test('approves catalog photos at the minimum and recommends higher resolution for zoom', () => {
    const result = evaluateProductImageQuality(1600, 1600, 1_000_000);
    assert.equal(result.isApproved, true);
    assert.equal(result.issues.length, 0);
    assert.match(result.coachingAdvice[0], /2000px or larger/);
});

test('applies the selected image purpose resolution threshold', () => {
    assert.equal(evaluateProductImageQuality(1000, 1000, 500_000, 'SOCIAL').isApproved, true);
    assert.equal(evaluateProductImageQuality(1400, 1400, 500_000, 'DETAIL').isApproved, false);
    assert.equal(evaluateProductImageQuality(0, 1400, 500_000).isApproved, false);
});

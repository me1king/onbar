import assert from 'node:assert/strict';
import test from 'node:test';
import { InvalidProductImageError, validateProductImage } from '../lib/productImageValidation.mjs';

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

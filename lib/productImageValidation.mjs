const MIME_TYPES = new Map([
    ['image/jpeg', 'jpg'],
    ['image/png', 'png'],
    ['image/webp', 'webp'],
    ['image/avif', 'avif']
]);

export class InvalidProductImageError extends Error {}

export function validateProductImage(input, contentType) {
    const extension = MIME_TYPES.get(contentType);
    if (!extension || input.byteLength === 0) {
        throw new InvalidProductImageError('Choose a valid JPEG, PNG, WebP, or AVIF image.');
    }

    const bytes = new Uint8Array(input);
    const isJpeg = contentType === 'image/jpeg'
        && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isPng = contentType === 'image/png'
        && bytes.length >= 8
        && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
        && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
    const isWebp = contentType === 'image/webp'
        && bytes.length >= 12
        && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
        && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
    const isAvif = contentType === 'image/avif'
        && bytes.length >= 16
        && String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp'
        && ['avif', 'avis'].some(brand => {
            for (let offset = 8; offset + 4 <= Math.min(bytes.length, 64); offset += 4) {
                if (String.fromCharCode(...bytes.subarray(offset, offset + 4)) === brand) return true;
            }
            return false;
        });

    if (!isJpeg && !isPng && !isWebp && !isAvif) {
        throw new InvalidProductImageError('The image contents do not match the selected file type.');
    }

    return extension;
}

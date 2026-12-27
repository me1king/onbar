export class InvalidProductImageError extends Error {}

export function validateProductImage(input: Uint8Array, contentType: string): string;

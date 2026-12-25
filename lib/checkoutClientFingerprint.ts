export async function createCheckoutClientFingerprint(request: unknown, userId: string | null) {
  const serializedRequest = JSON.stringify({ request, userId });
  if (serializedRequest === undefined) {
    throw new Error('Checkout details could not be secured for retry.');
  }

  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(serializedRequest)
  );
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

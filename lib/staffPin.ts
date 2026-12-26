const PBKDF2_ITERATIONS = 210_000;
const PIN_PATTERN = /^\d{6,12}$/;

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(value: string) {
  if (!/^(?:[a-f0-9]{2})+$/i.test(value)) return null;
  return new Uint8Array(value.match(/.{2}/g)!.map(byte => Number.parseInt(byte, 16)));
}

async function derivePinHash(pin: string, salt: Uint8Array, iterations: number) {
  const saltBuffer = new Uint8Array(salt.length);
  saltBuffer.set(salt);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBuffer, iterations, hash: 'SHA-256' },
    key,
    256
  ));
}

export function isValidStaffPin(pin: string) {
  return PIN_PATTERN.test(pin) && !/^(\d)\1+$/.test(pin);
}

export function generateStaffPin() {
  const limit = Math.floor(0x1_0000_0000 / 90_000_000) * 90_000_000;
  const value = new Uint32Array(1);
  let pin = '';
  do {
    crypto.getRandomValues(value);
    pin = String(10_000_000 + (value[0] % 90_000_000));
  } while (value[0] >= limit || !isValidStaffPin(pin));
  return pin;
}

export async function hashStaffPin(pin: string) {
  if (!isValidStaffPin(pin)) throw new Error('Staff PIN must be 6-12 digits and cannot repeat one digit.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const digest = await derivePinHash(pin, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(digest)}`;
}

export function isHashedStaffPin(value: string) {
  return value.startsWith('pbkdf2$');
}

export async function verifyStaffPin(pin: string, storedValue: string) {
  const [algorithm, iterationText, saltText, digestText] = storedValue.split('$');
  if (algorithm !== 'pbkdf2') return null;
  const iterations = Number(iterationText);
  const salt = fromHex(saltText || '');
  const expected = fromHex(digestText || '');
  if (!Number.isSafeInteger(iterations) || iterations < 100_000 || iterations > 500_000
      || !salt || salt.length !== 16 || !expected || expected.length !== 32) {
    throw new Error('The stored staff PIN hash is invalid.');
  }
  const actual = await derivePinHash(pin, salt, iterations);
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= actual[index] ^ expected[index];
  return difference === 0;
}

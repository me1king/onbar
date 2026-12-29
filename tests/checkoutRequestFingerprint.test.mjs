import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/checkoutRequestFingerprint.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', 'require', compiled)(
  compiledModule,
  compiledModule.exports,
  require
);
const { createCheckoutRequestFingerprint } = compiledModule.exports;

const checkout = {
  userId: 'user-1',
  items: [
    { productId: 2, quantity: 1, size: 'Large', addonIds: ['b', 'a'] },
    { productId: 1, quantity: 2, size: 'Standard', addonIds: [] }
  ],
  customerName: 'Customer',
  customerPhone: '+254700000000',
  customerEmail: 'customer@example.com',
  paymentMethod: 'Daraja',
  sessionId: 'session-1',
  deliveryZoneId: 'zone-1',
  coordinates: { lat: -1.2, lng: 36.8 },
  deliveryBuilding: 'Building',
  deliveryLandmark: null,
  deliveryInstructions: null,
  notificationPreferences: null,
  couponCode: null,
  merchantOfferCode: null,
  usePoints: false,
  referralCode: null,
  attributionId: null,
  isGift: false,
  alcoholAgeConfirmed: true,
  giftMessage: null,
  giftRecipient: null,
  giftOccasion: null
};

test('checkout fingerprints are stable across line and add-on ordering', () => {
  const reordered = {
    ...checkout,
    items: [
      { ...checkout.items[0], addonIds: ['a', 'b'] },
      checkout.items[1]
    ].reverse()
  };

  assert.equal(
    createCheckoutRequestFingerprint(checkout, 'test-secret'),
    createCheckoutRequestFingerprint(reordered, 'test-secret')
  );
});

test('checkout fingerprints change when the requested payment changes', () => {
  assert.notEqual(
    createCheckoutRequestFingerprint(checkout, 'test-secret'),
    createCheckoutRequestFingerprint({ ...checkout, paymentMethod: 'Paystack' }, 'test-secret')
  );
});

test('checkout fingerprints change when split payment is selected', () => {
  assert.notEqual(
    createCheckoutRequestFingerprint(checkout, 'test-secret'),
    createCheckoutRequestFingerprint({ ...checkout, splitPayment: true }, 'test-secret')
  );
});

test('checkout fingerprints include merchant campaign attribution codes', () => {
  assert.notEqual(
    createCheckoutRequestFingerprint(checkout, 'test-secret'),
    createCheckoutRequestFingerprint({ ...checkout, merchantOfferCode: 'GROWTH10' }, 'test-secret')
  );
});

test('checkout fingerprints distinguish the experiment promotion assignment', () => {
  const baseline = { ...checkout, checkoutScreenExperimentId: 'experiment-1', checkoutScreenVariant: 'A' };
  assert.notEqual(
    createCheckoutRequestFingerprint(baseline, 'test-secret'),
    createCheckoutRequestFingerprint({ ...baseline, checkoutScreenVariant: 'B' }, 'test-secret')
  );
});

test('checkout fingerprints are keyed by a secret', () => {
  assert.notEqual(
    createCheckoutRequestFingerprint(checkout, 'first-secret'),
    createCheckoutRequestFingerprint(checkout, 'second-secret')
  );
});

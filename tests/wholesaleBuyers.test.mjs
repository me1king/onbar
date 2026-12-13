import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isWholesaleUuid,
  normalizeWholesaleBuyerDetails,
  normalizeWholesalePriceListItems,
  normalizeWholesaleQuoteItems
} from '../lib/wholesaleBuyers.mjs';

const productId = 'c09d724e-2eed-4a2d-b1ab-df62cab02322';
const variantId = 'a8761772-b3d2-48c3-a991-89c79cf44062';
const secondVariantId = '1c2b9b84-7b6f-4f47-bc8f-739e897c4028';

test('wholesale UUID validation accepts canonical IDs and rejects malformed values', () => {
  assert.equal(isWholesaleUuid(productId), true);
  assert.equal(isWholesaleUuid('bad-id'), false);
  assert.equal(isWholesaleUuid(null), false);
});

test('price list input is bounded, normalized and unique by variant', () => {
  const items = normalizeWholesalePriceListItems([{
    productId,
    variantId,
    priceMinor: '12500',
    minimumOrderQuantity: '6'
  }]);
  assert.deepEqual(items, [{ productId, variantId, priceMinor: 12500, minimumOrderQuantity: 6 }]);
  assert.equal(normalizeWholesalePriceListItems([]), null);
  assert.equal(normalizeWholesalePriceListItems([{
    productId, variantId, priceMinor: 0, minimumOrderQuantity: 1
  }]), null);
  assert.equal(normalizeWholesalePriceListItems([
    { productId, variantId, priceMinor: 100, minimumOrderQuantity: 1 },
    { productId, variantId, priceMinor: 200, minimumOrderQuantity: 2 }
  ]), null);
});

test('quote quantities are validated without treating a quote as an order', () => {
  assert.deepEqual(
    normalizeWholesaleQuoteItems([{ productId, variantId, quantity: '12' }]),
    [{ productId, variantId, quantity: 12 }]
  );
  assert.equal(normalizeWholesaleQuoteItems([{ productId, variantId, quantity: 0 }]), null);
  assert.equal(normalizeWholesaleQuoteItems([{
    productId: 'invalid', variantId: secondVariantId, quantity: 1
  }]), null);
});

test('buyer details are trimmed and length checked', () => {
  assert.deepEqual(
    normalizeWholesaleBuyerDetails({ businessName: '  Corner Shop  ', contactName: '  Alex  ' }),
    { businessName: 'Corner Shop', contactName: 'Alex' }
  );
  assert.equal(normalizeWholesaleBuyerDetails({ businessName: 'x', contactName: 'Alex' }), null);
});

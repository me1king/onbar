import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_SUPPLIER_INVOICE_BYTES,
  validateSupplierInvoiceDocument,
  validateSupplierInvoiceLines
} from '../lib/merchantSupplierInvoice.mjs';

test('invoice uploads require a small supported document with a matching signature', () => {
  assert.equal(MAX_SUPPLIER_INVOICE_BYTES, 10 * 1024 * 1024);
  assert.equal(validateSupplierInvoiceDocument('application/pdf', Buffer.from('%PDF-1.7')).valid, true);
  assert.equal(validateSupplierInvoiceDocument('image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).valid, true);
  assert.equal(validateSupplierInvoiceDocument('image/jpeg', Buffer.from('%PDF-1.7')).valid, false);
  assert.equal(validateSupplierInvoiceDocument('text/plain', Buffer.from('invoice')).valid, false);
  assert.equal(validateSupplierInvoiceDocument('application/pdf', Buffer.alloc(0)).valid, false);
});

test('invoice cost lines require explicit positive per-item costs and reject duplicates', () => {
  const result = validateSupplierInvoiceLines([{
    productId: '23',
    batchId: null,
    description: 'Bottle of ginger beer',
    quantity: '12',
    unit: 'bottles',
    unitCostKsh: '45.67'
  }]);
  assert.deepEqual(result, {
    valid: true,
    lines: [{
      productId: 23,
      batchId: null,
      description: 'Bottle of ginger beer',
      quantity: 12,
      unit: 'bottles',
      unitCostKsh: 45.67
    }]
  });
  assert.equal(validateSupplierInvoiceLines([
    { productId: 23, description: 'A', quantity: 1, unit: 'each', unitCostKsh: 10 },
    { productId: 23, description: 'B', quantity: 2, unit: 'each', unitCostKsh: 20 }
  ]).valid, false);
});

test('invoice totals cannot be substituted for product costs and invalid batch/amount values fail', () => {
  assert.equal(validateSupplierInvoiceLines([]).valid, false);
  assert.equal(validateSupplierInvoiceLines([{
    productId: 23, batchId: 'not-a-uuid', description: 'A', quantity: 1, unit: 'each', unitCostKsh: 10
  }]).valid, false);
  assert.equal(validateSupplierInvoiceLines([{
    productId: 23, description: 'A', quantity: 1, unit: 'each', unitCostKsh: 0
  }]).valid, false);
  assert.equal(validateSupplierInvoiceLines([{
    productId: 23, description: 'A', quantity: 1, unit: 'each', unitCostKsh: 10.001
  }]).valid, false);
  assert.equal(validateSupplierInvoiceLines([{
    productId: 23, description: 'A', quantity: 0.0001, unit: 'each', unitCostKsh: 10
  }]).valid, false);
});

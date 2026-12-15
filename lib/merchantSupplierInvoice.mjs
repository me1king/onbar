export const MAX_SUPPLIER_INVOICE_BYTES = 10 * 1024 * 1024;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const signatures = {
  'application/pdf': bytes => bytes.length >= 5
    && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d,
  'image/jpeg': bytes => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/png': bytes => bytes.length >= 8
    && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value),
  'image/webp': bytes => bytes.length >= 12
    && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
};

export function validateSupplierInvoiceDocument(contentType, value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value || []);
  if (!Number.isInteger(bytes.length) || bytes.length < 1 || bytes.length > MAX_SUPPLIER_INVOICE_BYTES) {
    return { valid: false, error: 'Choose a non-empty invoice under 10 MB.' };
  }
  if (!signatures[contentType]?.(bytes)) {
    return { valid: false, error: 'Invoice must be a PDF, JPEG, PNG, or WebP file with a matching file signature.' };
  }
  return { valid: true };
}

export function validateSupplierInvoiceLines(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    return { valid: false, error: 'Add between 1 and 100 verified invoice lines.' };
  }
  const seenProducts = new Set();
  const lines = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { valid: false, error: 'Each invoice line must match a catalog product.' };
    }
    const productId = Number(raw.productId);
    const batchId = raw.batchId === '' || raw.batchId == null ? null : raw.batchId;
    const description = typeof raw.description === 'string' ? raw.description.trim() : '';
    const unit = typeof raw.unit === 'string' ? raw.unit.trim() : '';
    const quantity = Number(raw.quantity);
    const unitCostKsh = Number(raw.unitCostKsh);
    const cents = Math.round(unitCostKsh * 100);
    if (!Number.isSafeInteger(productId) || productId < 1
      || (batchId !== null && (typeof batchId !== 'string' || !uuidPattern.test(batchId)))
      || description.length < 1 || description.length > 120
      || unit.length < 1 || unit.length > 30
      || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1000000
      || Math.round(quantity * 1000) !== quantity * 1000
      || !Number.isFinite(unitCostKsh) || unitCostKsh <= 0 || unitCostKsh > 100000000
      || !Number.isSafeInteger(cents) || cents / 100 !== unitCostKsh) {
      return { valid: false, error: 'Check each product, invoice description, quantity, unit, and positive per-unit KES cost.' };
    }
    if (seenProducts.has(productId)) {
      return { valid: false, error: 'Use one verified invoice line per catalog product; combine duplicate product lines first.' };
    }
    seenProducts.add(productId);
    lines.push({
      productId,
      batchId,
      description,
      quantity,
      unit,
      unitCostKsh: cents / 100
    });
  }
  return { valid: true, lines };
}

export type MerchantBatchCsvRow = {
  productId: number;
  lotCode: string;
  quantity: number;
  supplierName: string;
  expiryAt: string | null;
  notes: string;
  rowNumber: number;
};

const requiredColumns = ['product_id', 'lot_code', 'quantity'] as const;
const allowedColumns = new Set([
  ...requiredColumns,
  'supplier_name',
  'expiry_at',
  'storage_notes'
]);

function parseCsvRecords(input: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"' && cell.length === 0) {
      quoted = true;
    } else if (character === ',') {
      row.push(cell);
      cell = '';
    } else if (character === '\n' || character === '\r') {
      row.push(cell);
      if (row.some(value => value.trim())) rows.push(row);
      row = [];
      cell = '';
      if (character === '\r' && input[index + 1] === '\n') index += 1;
    } else {
      cell += character;
    }
  }
  if (quoted) throw new Error('The CSV has an unclosed quoted field.');
  row.push(cell);
  if (row.some(value => value.trim())) rows.push(row);
  return rows;
}

export function parseMerchantBatchCsv(input: string): MerchantBatchCsvRow[] {
  if (input.length > 500_000) throw new Error('The CSV must be 500 KB or smaller.');
  const records = parseCsvRecords(input.replace(/^\uFEFF/, ''));
  if (records.length < 2) throw new Error('Add at least one stock row below the CSV header.');

  const headers = records[0].map(value => value.trim().toLowerCase());
  if (new Set(headers).size !== headers.length || headers.some(header => !allowedColumns.has(header))) {
    throw new Error('Use unique CSV headers: product_id, lot_code, quantity, supplier_name, expiry_at, storage_notes.');
  }
  const missing = requiredColumns.filter(column => !headers.includes(column));
  if (missing.length) throw new Error(`The CSV is missing required column(s): ${missing.join(', ')}.`);

  const column = (values: string[], name: string) => {
    const index = headers.indexOf(name);
    return index < 0 ? '' : values[index]?.trim() || '';
  };
  const parsedRows = records.slice(1).map((values, index) => {
    if (values.length !== headers.length) {
      throw new Error(`CSV row ${index + 2} has ${values.length} values; expected ${headers.length}.`);
    }
    const productId = Number(column(values, 'product_id'));
    const quantity = Number(column(values, 'quantity'));
    const lotCode = column(values, 'lot_code');
    const supplierName = column(values, 'supplier_name');
    const expiryText = column(values, 'expiry_at');
    const notes = column(values, 'storage_notes');
    if (!Number.isSafeInteger(productId) || productId <= 0
      || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000
      || !lotCode || lotCode.length > 120
      || supplierName.length > 160 || notes.length > 1000
      || (expiryText && !/^\d{4}-\d{2}-\d{2}$/.test(expiryText))) {
      throw new Error(`CSV row ${index + 2} has an invalid product ID, lot code, quantity, supplier, expiry date, or note.`);
    }
    if (expiryText) {
      const expiry = new Date(`${expiryText}T00:00:00.000Z`);
      if (!Number.isFinite(expiry.getTime()) || expiry.toISOString().slice(0, 10) !== expiryText) {
        throw new Error(`CSV row ${index + 2} has an invalid expiry date.`);
      }
    }
    return {
      productId,
      lotCode,
      quantity,
      supplierName,
      expiryAt: expiryText || null,
      notes,
      rowNumber: index + 2
    };
  });
  if (parsedRows.length > 50) throw new Error('Import up to 50 batches at a time.');

  const uniqueLotCodes = new Set<string>();
  for (const row of parsedRows) {
    const key = `${row.productId}:${row.lotCode.toLocaleLowerCase()}`;
    if (uniqueLotCodes.has(key)) throw new Error(`CSV row ${row.rowNumber} repeats a lot code for the same product.`);
    uniqueLotCodes.add(key);
  }
  return parsedRows;
}

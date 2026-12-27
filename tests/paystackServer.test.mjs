import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/paystackServer.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', 'require', compiled)(compiledModule, compiledModule.exports, require);
const { recordVerifiedPaystackPayment } = compiledModule.exports;

function createDatabase(existingPayment) {
    const upsertCalls = [];
    const database = {
        from(table) {
            assert.equal(table, 'payment_confirmations');
            return {
                upsert(row, options) {
                    upsertCalls.push({ row, options });
                    return { error: null };
                },
                select() {
                    return {
                        eq(column, value) {
                            assert.equal(column, 'reference');
                            assert.equal(value, existingPayment.reference);
                            return { maybeSingle: async () => ({ data: existingPayment, error: null }) };
                        }
                    };
                }
            };
        }
    };
    return { database, upsertCalls };
}

test('replayed payment confirmations are idempotent when the saved transaction matches', async () => {
    const existing = {
        order_id: 42,
        amount_kobo: 120000,
        currency: 'KES',
        reference: 'paystack-ref-42'
    };
    const { database, upsertCalls } = createDatabase(existing);

    await recordVerifiedPaystackPayment(database, {
        orderId: 42,
        reference: existing.reference,
        amountKobo: 120000,
        source: 'webhook'
    });

    assert.equal(upsertCalls.length, 1);
    assert.equal(upsertCalls[0].options.ignoreDuplicates, true);
    assert.equal(upsertCalls[0].row.reference, existing.reference);
});

test('a reused payment reference with different order details is rejected', async () => {
    const { database } = createDatabase({
        order_id: 41,
        amount_kobo: 120000,
        currency: 'KES',
        reference: 'paystack-ref-42'
    });

    await assert.rejects(
        recordVerifiedPaystackPayment(database, {
            orderId: 42,
            reference: 'paystack-ref-42',
            amountKobo: 120000,
            source: 'server_verification'
        }),
        /already been recorded for different order details/
    );
});

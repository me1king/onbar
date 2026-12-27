import assert from 'node:assert/strict';
import test from 'node:test';
import { runProductionSmoke, validateProductionOrigin } from '../scripts/production-smoke.mjs';

test('production smoke requires a credential-free HTTPS origin', () => {
    assert.equal(validateProductionOrigin('https://www.onlinebar.co.ke'), 'https://www.onlinebar.co.ke');
    for (const invalid of [
        'http://www.onlinebar.co.ke',
        'https://user:password@www.onlinebar.co.ke',
        'https://www.onlinebar.co.ke/path',
        'https://www.onlinebar.co.ke/?token=secret'
    ]) {
        assert.throws(() => validateProductionOrigin(invalid), /credential-free HTTPS origin/);
    }
});

test('production smoke validates readiness, storefront, and admin login probes', async () => {
    const requested = [];
    const results = await runProductionSmoke('https://www.onlinebar.co.ke', async (url, options) => {
        requested.push({ url: url.toString(), options });
        if (url.pathname === '/api/ready') {
            return new Response(JSON.stringify({ status: 'READY', checks: { database: 'OK' } }), {
                status: 200,
                headers: { 'content-type': 'application/json' }
            });
        }
        return new Response('<html></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' }
        });
    });
    assert.deepEqual(results.map(result => result.path), ['/api/ready', '/', '/lord/login']);
    assert.equal(requested.every(({ options }) => options.cache === 'no-store'), true);
});

test('production smoke fails closed when readiness reports database failure', async () => {
    await assert.rejects(
        runProductionSmoke('https://www.onlinebar.co.ke', async () =>
            new Response(JSON.stringify({ status: 'NOT_READY', checks: { database: 'UNAVAILABLE' } }), {
                status: 503,
                headers: { 'content-type': 'application/json' }
            })),
        /Production smoke failed for \/api\/ready \(HTTP 503\)/
    );
});

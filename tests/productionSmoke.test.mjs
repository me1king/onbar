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

test('production smoke validates readiness, storefront, admin login, catalog, and direct image delivery', async () => {
    const requested = [];
    const results = await runProductionSmoke('https://www.onlinebar.co.ke', async (url, options) => {
        requested.push({ url: url.toString(), options });
        if (url.pathname === '/api/ready') {
            return new Response(JSON.stringify({ status: 'READY', checks: { database: 'OK' } }), {
                status: 200,
                headers: { 'content-type': 'application/json' }
            });
        }
        if (url.pathname === '/api/catalog/products') {
            return new Response(JSON.stringify({
                products: [{
                    image_url: 'https://project.supabase.co/storage/v1/object/public/onlinebar-assets/products/gin.webp'
                }]
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.hostname === 'project.supabase.co') {
            return new Response('image data', { status: 200, headers: { 'content-type': 'image/webp' } });
        }
        return new Response('<html></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' }
        });
    });
    assert.deepEqual(results.map(result => result.path), [
        '/api/ready',
        '/',
        '/lord/login',
        '/api/catalog/products?limit=1',
        '/storage/v1/object/public/onlinebar-assets/products/gin.webp'
    ]);
    assert.equal(requested.every(({ options }) => options.cache === 'no-store'), true);
    assert.equal(requested.at(-1).options.redirect, 'error');
    assert.equal(requested.some(({ url }) => url.includes('/_next/image')), false);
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

test('production smoke refuses product images outside the public Supabase assets bucket', async () => {
    let catalogReached = false;
    await assert.rejects(
        runProductionSmoke('https://www.onlinebar.co.ke', async url => {
            if (url.pathname === '/api/ready') {
                return new Response(JSON.stringify({ status: 'READY', checks: { database: 'OK' } }), {
                    status: 200,
                    headers: { 'content-type': 'application/json' }
                });
            }
            if (url.pathname === '/') return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
            if (url.pathname === '/lord/login') return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
            catalogReached = true;
            return new Response(JSON.stringify({
                products: [{ image_url: 'https://attacker.example/image.webp' }]
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }),
        /Production smoke failed for \/api\/catalog\/products\?limit=1/
    );
    assert.equal(catalogReached, true);
});

import { pathToFileURL } from 'node:url';

const REQUEST_TIMEOUT_MS = 15_000;

export function validateProductionOrigin(value) {
    let url;
    try {
        url = new URL(value);
    } catch {
        throw new Error('PRODUCTION_BASE_URL must be a valid HTTPS origin.');
    }
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password
        || url.pathname !== '/' || url.search || url.hash) {
        throw new Error('PRODUCTION_BASE_URL must be a credential-free HTTPS origin without a path, query, or fragment.');
    }
    return url.origin;
}

export async function runProductionSmoke(baseUrl, fetchImplementation = fetch) {
    const origin = validateProductionOrigin(baseUrl);
    let catalogImageUrl = null;
    const probes = [
        {
            path: '/api/ready',
            validate: async response => {
                const result = await response.json();
                return result.status === 'READY' && result.checks?.database === 'OK';
            }
        },
        {
            path: '/',
            validate: response => response.headers.get('content-type')?.includes('text/html') === true
        },
        {
            path: '/lord/login',
            validate: response => response.headers.get('content-type')?.includes('text/html') === true
        },
        {
            path: '/api/catalog/products?limit=1',
            validate: async response => {
                const result = await response.json();
                const product = Array.isArray(result.products) ? result.products[0] : null;
                const imageUrl = typeof product?.image_url === 'string' && product.image_url.trim()
                    ? product.image_url.trim()
                    : Array.isArray(product?.images)
                        ? product.images.find(value => typeof value === 'string' && value.trim())?.trim()
                        : null;
                if (!imageUrl) return false;

                let parsedImageUrl;
                try {
                    parsedImageUrl = new URL(imageUrl);
                } catch {
                    return false;
                }
                if (parsedImageUrl.protocol !== 'https:' || parsedImageUrl.username || parsedImageUrl.password
                    || !parsedImageUrl.hostname.endsWith('.supabase.co')
                    || !parsedImageUrl.pathname.startsWith('/storage/v1/object/public/onlinebar-assets/')) {
                    return false;
                }
                catalogImageUrl = parsedImageUrl;
                return true;
            }
        }
    ];

    const results = [];
    for (const probe of probes) {
        const url = new URL(probe.path, origin);
        const response = await fetchImplementation(url, {
            cache: 'no-store',
            redirect: 'follow',
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
        if (!response.ok || !(await probe.validate(response))) {
            throw new Error(`Production smoke failed for ${probe.path} (HTTP ${response.status}).`);
        }
        results.push({ path: probe.path, status: response.status });
    }

    const imageResponse = await fetchImplementation(catalogImageUrl, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!imageResponse.ok || !imageResponse.headers.get('content-type')?.toLowerCase().startsWith('image/')) {
        throw new Error(`Production smoke failed for catalog product image (HTTP ${imageResponse.status}).`);
    }
    results.push({ path: catalogImageUrl.pathname, status: imageResponse.status });
    return results;
}

async function main() {
    const baseUrl = process.env.PRODUCTION_BASE_URL?.trim();
    if (!baseUrl) throw new Error('Set PRODUCTION_BASE_URL to the deployed HTTPS origin.');

    const results = await runProductionSmoke(baseUrl);
    for (const result of results) {
        console.log(`PASS ${result.path} (${result.status})`);
    }
    console.log(`Production smoke passed: ${results.length} probes.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(error => {
        console.error(error instanceof Error ? error.message : 'Production smoke check failed.');
        process.exitCode = 1;
    });
}

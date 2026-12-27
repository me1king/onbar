export function getCatalogProductIssues(product, imageCheck) {
    const issues = [];
    const imageUrl = typeof product.image_url === 'string' && product.image_url.trim()
        ? product.image_url.trim()
        : Array.isArray(product.images)
            ? product.images.find(url => typeof url === 'string' && url.trim())?.trim() || ''
            : '';

    if (!imageUrl) {
        issues.push({ code: 'missing-image', label: 'No product image' });
    } else if (imageCheck?.status === 'broken') {
        issues.push({ code: 'broken-image', label: 'Image failed to load' });
    } else if (imageCheck?.status === 'loaded' && (imageCheck.width < 1200 || imageCheck.height < 1200)) {
        issues.push({ code: 'low-resolution', label: `Low resolution (${imageCheck.width}x${imageCheck.height})` });
    }

    if (typeof product.name !== 'string' || !product.name.trim()) {
        issues.push({ code: 'missing-name', label: 'Product name is missing' });
    }
    if (typeof product.category !== 'string' || !product.category.trim()) {
        issues.push({ code: 'missing-category', label: 'Category is missing' });
    }
    if (typeof product.description !== 'string' || !product.description.trim()) {
        issues.push({ code: 'missing-description', label: 'Description is missing' });
    }
    const price = typeof product.price === 'number' || typeof product.price === 'string' ? Number(product.price) : NaN;
    const costPrice = typeof product.cost_price === 'number' || typeof product.cost_price === 'string'
        ? Number(product.cost_price)
        : NaN;
    const stock = typeof product.stock === 'number' || typeof product.stock === 'string'
        ? Number(product.stock)
        : NaN;
    if (!Number.isFinite(price) || price <= 0) {
        issues.push({ code: 'invalid-price', label: 'Price must be greater than zero' });
    }
    if (Number.isFinite(stock) && stock < 0) {
        issues.push({ code: 'invalid-stock', label: 'Stock cannot be negative' });
    }
    if (Number.isFinite(costPrice) && Number.isFinite(price) && costPrice > price) {
        issues.push({ code: 'cost-exceeds-price', label: 'Cost is higher than selling price' });
    }

    return issues;
}

export function getCatalogProductImageUrl(product) {
    if (typeof product.image_url === 'string' && product.image_url.trim()) return product.image_url.trim();
    if (Array.isArray(product.images)) {
        return product.images.find(url => typeof url === 'string' && url.trim())?.trim() || '';
    }
    return '';
}

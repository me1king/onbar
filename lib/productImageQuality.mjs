const PREFERRED_PRODUCT_IMAGE_DIMENSION = 2000;

export function evaluateProductImageQuality(width, height, fileSize, purpose = 'MAIN') {
    const issues = [];
    const coachingAdvice = [];
    const minDimension = purpose === 'SOCIAL' ? 800 : purpose === 'DETAIL' ? 1500 : 1200;
    const validDimensions = Number.isSafeInteger(width) && Number.isSafeInteger(height)
        && width > 0 && height > 0;

    if (!validDimensions) {
        issues.push('Image dimensions could not be read.');
        coachingAdvice.push('Choose a valid, decodable image file.');
        return { isApproved: false, issues, coachingAdvice };
    }

    if (width < minDimension || height < minDimension) {
        issues.push(`Resolution too low: ${width}x${height}px. Minimum is ${minDimension}x${minDimension}px.`);
        coachingAdvice.push('Use the original full-resolution photo; avoid screenshots or thumbnails.');
    } else if (width < PREFERRED_PRODUCT_IMAGE_DIMENSION || height < PREFERRED_PRODUCT_IMAGE_DIMENSION) {
        coachingAdvice.push(`Passes the minimum. ${PREFERRED_PRODUCT_IMAGE_DIMENSION}px or larger on both sides is recommended for zoom.`);
    }

    const aspectRatio = width / height;
    if (aspectRatio < 0.9 || aspectRatio > 1.1) {
        coachingAdvice.push('This photo will be centered on a square background for consistent catalog display.');
    }
    if (Number.isFinite(fileSize) && fileSize > 5 * 1024 * 1024) {
        coachingAdvice.push('The large source file will be optimized for web display when prepared.');
    }

    return {
        isApproved: width >= minDimension && height >= minDimension,
        issues,
        coachingAdvice
    };
}

/**
 * Product image checks for minimum resolution and consistent catalog framing.
 */
import { evaluateProductImageQuality } from '@/lib/productImageQuality.mjs';

export type ImagePurpose = 'MAIN' | 'LIFESTYLE' | 'DETAIL' | 'SOCIAL' | 'TEXTURE_3D';

export interface ImageAuditResult {
    width: number;
    height: number;
    format: string;
    aspectRatio: number;
    issues: string[];
    isApproved: boolean;
    coachingAdvice: string[];
}

/**
 * Checks image dimensions and framing before allowing a product photo to upload.
 */
export async function auditImageQuality(file: File, purpose: ImagePurpose = 'MAIN'): Promise<ImageAuditResult> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('The selected image could not be read.'));
        reader.onload = (e) => {
            if (typeof e.target?.result !== 'string') {
                reject(new Error('The selected image could not be read.'));
                return;
            }
            const img = new Image();
            img.onerror = () => reject(new Error('The selected image could not be decoded. Choose a JPEG, PNG, WebP, or AVIF image.'));
            img.onload = () => {
                const width = img.width;
                const height = img.height;
                if (!width || !height) {
                    reject(new Error('The selected image has invalid dimensions.'));
                    return;
                }
                const format = file.type.split('/')[1] || 'unknown';
                const aspectRatio = width / height;
                const quality = evaluateProductImageQuality(width, height, file.size, purpose);

                resolve({
                    width,
                    height,
                    format,
                    aspectRatio,
                    ...quality
                });
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

/**
 * Advanced Auto-Fix: Normalizes, Centers, and Enhances
 */
export async function autoFixImage(file: File): Promise<Blob> {
    return new Promise((resolve) => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const img = new Image();

        img.onload = () => {
            const size = Math.min(Math.max(img.width, img.height), 2400);
            canvas.width = size;
            canvas.height = size;

            if (ctx) {
                // 1. Studio Background
                ctx.fillStyle = '#FFFFFF';
                ctx.fillRect(0, 0, size, size);

                // 2. Center with Padding
                const padding = size * 0.12;
                const drawSize = size - (padding * 2);

                let dx = padding;
                let dy = padding;
                let dWidth = drawSize;
                let dHeight = drawSize;

                if (img.width > img.height) {
                    dHeight = (img.height / img.width) * drawSize;
                    dy = (size - dHeight) / 2;
                } else {
                    dWidth = (img.width / img.height) * drawSize;
                    dx = (size - dWidth) / 2;
                }

                // 3. Neural-Style Enhancement (Canvas Filters)
                ctx.filter = 'brightness(1.05) contrast(1.1) saturate(1.1)';
                ctx.drawImage(img, dx, dy, dWidth, dHeight);

                canvas.toBlob((blob) => {
                    if (blob) resolve(blob);
                }, 'image/webp', 0.95);
            }
        };

        const reader = new FileReader();
        reader.onload = (e) => {
            img.src = e.target?.result as string;
        };
        reader.readAsDataURL(file);
    });
}

/**
 * Standard Canvas (Centering & Padding Only)
 */
export async function standardizeImageCanvas(file: File): Promise<Blob> {
    return new Promise((resolve, reject) => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const img = new Image();

        if (!ctx) {
            reject(new Error('This browser could not prepare the selected image.'));
            return;
        }

        img.onerror = () => reject(new Error('The selected image could not be decoded. Choose a JPEG, PNG, WebP, or AVIF image.'));
        img.onload = () => {
            if (!img.width || !img.height) {
                reject(new Error('The selected image has invalid dimensions.'));
                return;
            }
            const size = Math.max(img.width, img.height);
            canvas.width = size;
            canvas.height = size;

            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, size, size);

            const padding = size * 0.1;
            const drawSize = size - (padding * 2);

            let dx = padding;
            let dy = padding;
            let dWidth = drawSize;
            let dHeight = drawSize;

            if (img.width > img.height) {
                dHeight = (img.height / img.width) * drawSize;
                dy = (size - dHeight) / 2;
            } else {
                dWidth = (img.width / img.height) * drawSize;
                dx = (size - dWidth) / 2;
            }

            ctx.drawImage(img, dx, dy, dWidth, dHeight);

            canvas.toBlob((blob) => {
                if (blob) resolve(blob);
                else reject(new Error('The selected image could not be prepared for upload.'));
            }, 'image/webp', 0.9);
        };

        const reader = new FileReader();
        reader.onerror = () => reject(new Error('The selected image could not be read.'));
        reader.onload = (e) => {
            if (typeof e.target?.result !== 'string') {
                reject(new Error('The selected image could not be read.'));
                return;
            }
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

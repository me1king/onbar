export function evaluateProductImageQuality(
    width: number,
    height: number,
    fileSize: number,
    purpose?: string
): {
    isApproved: boolean;
    issues: string[];
    coachingAdvice: string[];
};

export async function readJsonResponse<T>(response: Response, endpointLabel: string): Promise<T> {
    const body = await response.text();
    if (!body.trim()) {
        throw new Error(`${endpointLabel} returned an empty response (HTTP ${response.status}).`);
    }

    try {
        return JSON.parse(body) as T;
    } catch {
        const plainText = body.trim().replace(/\s+/g, ' ');
        const safePlainText = plainText.length <= 200 && !/[<>]/.test(plainText)
            ? `: ${plainText}`
            : '';
        throw new Error(`${endpointLabel} returned a non-JSON response (HTTP ${response.status})${safePlainText}.`);
    }
}

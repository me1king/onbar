function getSessionSecret() {
  return process.env.ADMIN_SESSION_SECRET?.trim() || process.env.ADMIN_PASSWORD?.trim();
}

export const ADMIN_SESSION_TTL_SECONDS = 30 * 60;

const fullAdminPermissions = [
  'can_view_revenue',
  'can_manage_inventory',
  'can_manage_orders',
  'can_delete_items',
  'can_execute_payouts',
  'can_view_audit_logs',
  'can_manage_settings',
  'can_manage_staff',
  'can_view_sensitive_data',
  'can_view_sensitive_rider_data',
  'can_manage_communications',
  'can_manage_customer_care',
  'can_manage_broadcast',
  'can_manage_marketing',
  'can_manage_affiliates',
  'can_manage_blog',
  'can_manage_media',
  'can_manage_kitchen',
] as const;

/**
 * Universal Base64 Encoder (Safe for Unicode and Edge Runtime)
 */
function toBase64(str: string): string {
    const encoder = new TextEncoder();
    const data = encoder.encode(str);
    let binary = "";
    const bytes = new Uint8Array(data);
    for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

/**
 * Universal Base64 Decoder (Safe for Unicode and Edge Runtime)
 */
function fromBase64(str: string): string {
    const binary = atob(str);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    const decoder = new TextDecoder();
    return decoder.decode(bytes);
}

/**
 * Portable signing function using Web Crypto API (Edge Runtime Compatible)
 */
async function signToken(token: string) {
  const sessionSecret = getSessionSecret();
  if (!sessionSecret) {
    throw new Error('Admin session signing is not configured.');
  }

  const encoder = new TextEncoder();
  const keyData = encoder.encode(sessionSecret);
  const data = encoder.encode(token);

  const key = await crypto.subtle.importKey(
    'raw',
    keyData,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign('HMAC', key, data);

  // Convert signature to hex string
  return Array.from(new Uint8Array(signature))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Creates a session cookie with role, granular permissions, and optional supplier ID
 */
export async function createSessionCookie(
    role: string = 'owner',
    permissions: Record<string, boolean | string[]> = {},
    supplier_id: string | null = null,
    email = '',
    staffId?: string,
    sessionVersion = 0
) {
  const token = crypto.randomUUID();
  const issuedAt = Date.now();
  const payload = JSON.stringify({
    role,
    permissions,
    supplier_id,
    email,
    staffId,
    sessionVersion,
    issuedAt,
    expiresAt: issuedAt + ADMIN_SESSION_TTL_SECONDS * 1000
  });

  const base64Payload = toBase64(payload);

  const signature = await signToken(`${token}.${base64Payload}`);
  return `${signature}.${token}.${base64Payload}`;
}

/**
 * Verifies the cookie and returns the role, permissions, and supplier ID if valid
 */
export async function verifySessionCookie(value?: string): Promise<{
    role: string;
    permissions: Record<string, boolean | string[]>;
    supplier_id?: string | null;
    email?: string;
    staff_id?: string;
    session_version?: number;
} | null> {
  if (!value || !getSessionSecret()) return null;

  try {
    const parts = value.split('.');
    if (parts.length !== 3) return null;

    const [signature, token, base64Payload] = parts;

    if (!/^[a-f0-9]{64}$/i.test(signature)) {
      return null;
    }

    const sessionSecret = getSessionSecret();
    if (!sessionSecret) return null;
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(sessionSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const signatureBytes = new Uint8Array(signature.match(/.{2}/g)!.map(byte => parseInt(byte, 16)));
    const isSignatureValid = await crypto.subtle.verify(
      'HMAC',
      key,
      signatureBytes,
      new TextEncoder().encode(`${token}.${base64Payload}`)
    );
    if (!isSignatureValid) return null;

    const payload: unknown = JSON.parse(fromBase64(base64Payload));
    if (typeof payload !== 'object' || payload === null) return null;
    const session = payload as {
      role?: unknown;
      permissions?: unknown;
      supplier_id?: unknown;
      email?: unknown;
      staffId?: unknown;
      sessionVersion?: unknown;
      issuedAt?: unknown;
      expiresAt?: unknown;
    };
    if (
      typeof session.role !== 'string'
      || typeof session.permissions !== 'object'
      || session.permissions === null
      || typeof session.issuedAt !== 'number'
      || typeof session.expiresAt !== 'number'
      || (session.staffId !== undefined && typeof session.staffId !== 'string')
      || (session.sessionVersion !== undefined
        && (!Number.isSafeInteger(session.sessionVersion) || (session.sessionVersion as number) < 0))
      || session.issuedAt > Date.now()
      || session.expiresAt <= Date.now()
      || session.expiresAt - session.issuedAt > ADMIN_SESSION_TTL_SECONDS * 1000
    ) return null;

    const normalizedRole = session.role.trim().toLowerCase();
    const isFullAdmin = normalizedRole === 'admin' || normalizedRole === 'super_admin';
    const permissions = session.permissions as Record<string, boolean | string[]>;
    const effectivePermissions = isFullAdmin
        ? { ...permissions, ...Object.fromEntries(fullAdminPermissions.map(permission => [permission, true])), is_administrator: true }
        : permissions;

    return {
        role: normalizedRole === 'super_admin' ? 'admin' : normalizedRole,
        permissions: effectivePermissions,
        supplier_id: typeof session.supplier_id === 'string' ? session.supplier_id : null,
        email: typeof session.email === 'string' ? session.email : undefined,
        staff_id: typeof session.staffId === 'string' ? session.staffId : undefined,
        session_version: typeof session.sessionVersion === 'number' ? session.sessionVersion : 0
    };
  } catch (err) {
    console.error("Auth Verification Error:", err);
    return null;
  }
}

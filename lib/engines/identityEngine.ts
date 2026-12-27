/**
 * ONLINE BAR: IDENTITY ENGINE (RBAC)
 * Centralizes permission checks and role-based access logic.
 */

export type Role =
    | 'OWNER'               // Full system access
    | 'SUPER_ADMIN'         // High level management
    | 'OPERATIONS_ADMIN'    // Orders, Riders, Dispatch
    | 'FINANCE_ADMIN'       // Ledger, Payouts, Reports
    | 'SUPPORT_ADMIN'       // Tickets, Messages, Reviews
    | 'SECURITY_ADMIN'      // Audit logs, Risk Engine, IP blocking
    | 'SUPPLIER_ADMIN'      // Limited to own inventory
    | 'RIDER_MANAGER'       // Limited to rider coordination
    | 'STAFF'               // Basic operational entry
    | 'VIEWER';             // Read-only access

export type Permission =
    | 'CAN_VIEW_REVENUE'
    | 'CAN_MANAGE_INVENTORY'
    | 'CAN_MANAGE_ORDERS'
    | 'CAN_EXECUTE_PAYOUTS'
    | 'CAN_VIEW_AUDIT_LOGS'
    | 'CAN_MANAGE_SETTINGS'
    | 'CAN_MANAGE_STAFF'
    | 'CAN_VIEW_SENSITIVE_DATA'
    | 'CAN_MANAGE_COMMUNICATIONS'
    | 'CAN_MANAGE_MARKETING'
    | 'CAN_MANAGE_KITCHEN';

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
    'OWNER': [
        'CAN_VIEW_REVENUE', 'CAN_MANAGE_INVENTORY', 'CAN_MANAGE_ORDERS',
        'CAN_EXECUTE_PAYOUTS', 'CAN_VIEW_AUDIT_LOGS', 'CAN_MANAGE_SETTINGS',
        'CAN_MANAGE_STAFF', 'CAN_VIEW_SENSITIVE_DATA', 'CAN_MANAGE_COMMUNICATIONS',
        'CAN_MANAGE_MARKETING'
    ],
    'SUPER_ADMIN': [
        'CAN_VIEW_REVENUE', 'CAN_MANAGE_INVENTORY', 'CAN_MANAGE_ORDERS',
        'CAN_VIEW_AUDIT_LOGS', 'CAN_MANAGE_SETTINGS', 'CAN_MANAGE_STAFF',
        'CAN_VIEW_SENSITIVE_DATA', 'CAN_MANAGE_COMMUNICATIONS', 'CAN_MANAGE_MARKETING'
    ],
    'OPERATIONS_ADMIN': [
        'CAN_MANAGE_INVENTORY', 'CAN_MANAGE_ORDERS', 'CAN_VIEW_SENSITIVE_DATA',
        'CAN_MANAGE_COMMUNICATIONS'
    ],
    'FINANCE_ADMIN': [
        'CAN_VIEW_REVENUE', 'CAN_EXECUTE_PAYOUTS', 'CAN_VIEW_AUDIT_LOGS'
    ],
    'SUPPORT_ADMIN': [
        'CAN_MANAGE_COMMUNICATIONS', 'CAN_MANAGE_ORDERS'
    ],
    'SECURITY_ADMIN': [
        'CAN_VIEW_AUDIT_LOGS', 'CAN_VIEW_SENSITIVE_DATA'
    ],
    'SUPPLIER_ADMIN': [
        'CAN_MANAGE_INVENTORY'
    ],
    'RIDER_MANAGER': [
        'CAN_MANAGE_ORDERS', 'CAN_VIEW_SENSITIVE_DATA'
    ],
    'STAFF': [
        'CAN_MANAGE_ORDERS'
    ],
    'VIEWER': [
        'CAN_VIEW_AUDIT_LOGS' // Limited read-only
    ]
};

/**
 * Checks if a user has a specific permission based on their role
 */
export function hasPermission(role: Role | string, permission: Permission): boolean {
    const normalizedRole = (role || 'STAFF').toUpperCase() as Role;
    const permissions = ROLE_PERMISSIONS[normalizedRole] || [];
    return permissions.includes(permission);
}

/**
 * Checks if a user can access a specific admin route
 */
export function canAccessRoute(
    role: Role | string,
    pathname: string,
    permissions: Record<string, boolean | string[]> = {}
): boolean {
    const r = (role || 'STAFF').toUpperCase() as Role;

    // Global Rules
    if (r === 'OWNER') return true;
    if (permissions.is_administrator === true) return true;

    const permissionKeys: Record<Permission, string> = {
        CAN_VIEW_REVENUE: 'can_view_revenue',
        CAN_MANAGE_INVENTORY: 'can_manage_inventory',
        CAN_MANAGE_ORDERS: 'can_manage_orders',
        CAN_EXECUTE_PAYOUTS: 'can_execute_payouts',
        CAN_VIEW_AUDIT_LOGS: 'can_view_audit_logs',
        CAN_MANAGE_SETTINGS: 'can_manage_settings',
        CAN_MANAGE_STAFF: 'can_manage_staff',
        CAN_VIEW_SENSITIVE_DATA: 'can_view_sensitive_data',
        CAN_MANAGE_COMMUNICATIONS: 'can_manage_communications',
        CAN_MANAGE_MARKETING: 'can_manage_marketing',
        CAN_MANAGE_KITCHEN: 'can_manage_kitchen'
    };
    const isAllowed = (permission: Permission) =>
        permissions[permissionKeys[permission]] === undefined
            ? hasPermission(r, permission)
            : permissions[permissionKeys[permission]] === true;

    if (pathname === '/lord') return isAllowed('CAN_VIEW_REVENUE');

    const routePermissions: [string[], Permission][] = [
        [['/lord/finance', '/lord/reports', '/lord/analytics', '/lord/behavior', '/lord/pulse', '/lord/merchant-revenue-forecast', '/lord/merchant-payments', '/lord/customer-intelligence', '/lord/demand', '/lord/halloween-intelligence', '/lord/vault'], 'CAN_VIEW_REVENUE'],
        [['/lord/payouts', '/lord/merchant-payouts'], 'CAN_EXECUTE_PAYOUTS'],
        [['/lord/staff'], 'CAN_MANAGE_STAFF'],
        [['/lord/audit'], 'CAN_VIEW_AUDIT_LOGS'],
        [['/lord/security', '/lord/settings', '/lord/ticketing', '/lord/experience', '/lord/concierge-trainer', '/lord/delivery-zones', '/lord/operations/vendors', '/lord/gamification'], 'CAN_MANAGE_SETTINGS'],
        [['/lord/marketing', '/lord/growth', '/lord/merchant-reel-studio', '/lord/broadcast', '/lord/blog', '/lord/content', '/lord/subscribers', '/lord/coupons', '/lord/spin-campaign', '/lord/media', '/lord/updates', '/lord/buzz', '/lord/leads', '/lord/affiliates'], 'CAN_MANAGE_MARKETING'],
        [['/lord/communications', '/lord/messages', '/lord/abandoned', '/lord/support', '/lord/customers', '/lord/waitlist', '/lord/reviews'], 'CAN_MANAGE_COMMUNICATIONS'],
        [['/lord/orders', '/lord/dispatch', '/lord/delivery', '/lord/riders', '/lord/operations/tasks', '/lord/operations', '/lord/traceability', '/lord/engraving-production'], 'CAN_MANAGE_ORDERS'],
        [        ['/lord/inventory', '/lord/forge', '/lord/souvenirs', '/lord/bites', '/lord/munchies', '/lord/warranty', '/lord/upload', '/lord/operations/sourcing', '/lord/operations/suppliers'], 'CAN_MANAGE_INVENTORY'],
        [['/lord/kitchen'], 'CAN_MANAGE_KITCHEN']
    ];

    const match = routePermissions
        .flatMap(([prefixes, permission]) => prefixes
            .filter(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`))
            .map(prefix => ({ prefix, permission })))
        .sort((left, right) => right.prefix.length - left.prefix.length)[0];
    return match ? isAllowed(match.permission) : false;
}

export function getAdminLandingPath(
    role: Role | string,
    permissions: Record<string, boolean | string[]> = {}
): string {
    const candidates = [
        '/lord',
        '/lord/orders',
        '/lord/inventory',
        '/lord/communications',
        '/lord/marketing',
        '/lord/kitchen',
        '/lord/payouts',
        '/lord/staff',
        '/lord/audit',
        '/lord/settings'
    ];
    return candidates.find(path => canAccessRoute(role, path, permissions))
        || '/lord/login?reason=no-access';
}

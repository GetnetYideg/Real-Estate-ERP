export type Role =
  | 'ADMIN'
  | 'PROPERTY_MANAGER'
  | 'ACCOUNTANT'
  | 'OWNER'
  | 'TENANT'
  | 'VENDOR'
  | 'APPLICANT';

export const STAFF_ROLES: readonly Role[] = ['ADMIN', 'PROPERTY_MANAGER', 'ACCOUNTANT'];
export const FINANCE_ROLES: readonly Role[] = ['ADMIN', 'ACCOUNTANT'];

export interface NavItem {
  label: string;
  to: string;
  group: string;
  roles: readonly Role[];
}

export function getPortalHome(role: Role): string {
  switch (role) {
    case 'ADMIN':
    case 'PROPERTY_MANAGER':
    case 'ACCOUNTANT':
      return '/staff/dashboard';
    case 'OWNER':
      return '/owner/dashboard';
    case 'TENANT':
      return '/tenant/home';
    case 'VENDOR':
      return '/vendor/jobs';
    case 'APPLICANT':
    default:
      return '/403';
  }
}

export const STAFF_NAV_ITEMS: readonly NavItem[] = [
  { label: 'Dashboard', to: '/staff/dashboard', group: 'Overview', roles: STAFF_ROLES },
  { label: 'Properties', to: '/staff/properties', group: 'Portfolio', roles: STAFF_ROLES },
  { label: 'Owners', to: '/staff/owners', group: 'Portfolio', roles: STAFF_ROLES },
  { label: 'Tenants', to: '/staff/tenants', group: 'Portfolio', roles: STAFF_ROLES },
  { label: 'Leases', to: '/staff/leases', group: 'Operations', roles: STAFF_ROLES },
  { label: 'Billing', to: '/staff/billing', group: 'Operations', roles: STAFF_ROLES },
  { label: 'Maintenance', to: '/staff/maintenance', group: 'Operations', roles: STAFF_ROLES },
  { label: 'Vendors', to: '/staff/vendors', group: 'Operations', roles: STAFF_ROLES },
  { label: 'Finance & Ledger', to: '/staff/finance', group: 'Accounting', roles: FINANCE_ROLES },
  { label: 'Reports', to: '/staff/reports', group: 'Analytics', roles: STAFF_ROLES },
  { label: 'Users', to: '/staff/admin/users', group: 'Admin', roles: ['ADMIN'] },
  { label: 'Audit Logs', to: '/staff/admin/audit-logs', group: 'Admin', roles: ['ADMIN'] },
  { label: 'Settings', to: '/staff/admin/settings', group: 'Admin', roles: ['ADMIN'] },
];

export const OWNER_NAV_ITEMS: readonly NavItem[] = [
  { label: 'Dashboard', to: '/owner/dashboard', group: 'Owner', roles: ['OWNER'] },
  { label: 'Properties', to: '/owner/properties', group: 'Owner', roles: ['OWNER'] },
  { label: 'Work Orders', to: '/owner/work-orders', group: 'Owner', roles: ['OWNER'] },
  { label: 'Statements', to: '/owner/statements', group: 'Owner', roles: ['OWNER'] },
  { label: 'Payouts', to: '/owner/payouts', group: 'Owner', roles: ['OWNER'] },
];

export const TENANT_NAV_ITEMS: readonly NavItem[] = [
  { label: 'Home', to: '/tenant/home', group: 'Tenant', roles: ['TENANT'] },
  { label: 'My Lease', to: '/tenant/lease', group: 'Tenant', roles: ['TENANT'] },
  { label: 'Invoices', to: '/tenant/invoices', group: 'Tenant', roles: ['TENANT'] },
  { label: 'Maintenance', to: '/tenant/maintenance', group: 'Tenant', roles: ['TENANT'] },
];

export const VENDOR_NAV_ITEMS: readonly NavItem[] = [
  { label: 'My Jobs', to: '/vendor/jobs', group: 'Vendor', roles: ['VENDOR'] },
];

export function canRoleAccess(role: Role, allowedRoles: readonly Role[]): boolean {
  return allowedRoles.includes(role);
}

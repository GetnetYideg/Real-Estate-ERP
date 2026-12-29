import { describe, expect, it } from 'vitest';
import { canRoleAccess, getPortalHome, STAFF_NAV_ITEMS } from './access';

describe('access matrix', () => {
  it('maps each role to its proper portal home', () => {
    expect(getPortalHome('ADMIN')).toBe('/staff/dashboard');
    expect(getPortalHome('PROPERTY_MANAGER')).toBe('/staff/dashboard');
    expect(getPortalHome('ACCOUNTANT')).toBe('/staff/dashboard');
    expect(getPortalHome('OWNER')).toBe('/owner/dashboard');
    expect(getPortalHome('TENANT')).toBe('/tenant/home');
    expect(getPortalHome('VENDOR')).toBe('/vendor/jobs');
    expect(getPortalHome('APPLICANT')).toBe('/403');
  });

  it('hides Finance & Admin nav items from PROPERTY_MANAGER', () => {
    const mgrItems = STAFF_NAV_ITEMS.filter((item) => canRoleAccess('PROPERTY_MANAGER', item.roles)).map(
      (i) => i.to,
    );
    expect(mgrItems).not.toContain('/staff/finance');
    expect(mgrItems).not.toContain('/staff/admin/users');
    expect(mgrItems).toContain('/staff/maintenance');

    const acctItems = STAFF_NAV_ITEMS.filter((item) => canRoleAccess('ACCOUNTANT', item.roles)).map(
      (i) => i.to,
    );
    expect(acctItems).toContain('/staff/finance');
    expect(acctItems).not.toContain('/staff/admin/settings');
  });
});

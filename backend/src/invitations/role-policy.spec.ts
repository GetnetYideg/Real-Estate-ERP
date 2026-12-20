import { Role } from '@prisma/client';
import { canInviteRole } from './role-policy';

describe('canInviteRole', () => {
  it('allows ADMIN to invite every role', () => {
    for (const role of Object.values(Role)) {
      expect(canInviteRole(Role.ADMIN, role)).toBe(true);
    }
  });

  it('allows PROPERTY_MANAGER to invite only OWNER, TENANT, and VENDOR', () => {
    expect(canInviteRole(Role.PROPERTY_MANAGER, Role.OWNER)).toBe(true);
    expect(canInviteRole(Role.PROPERTY_MANAGER, Role.TENANT)).toBe(true);
    expect(canInviteRole(Role.PROPERTY_MANAGER, Role.VENDOR)).toBe(true);

    expect(canInviteRole(Role.PROPERTY_MANAGER, Role.ADMIN)).toBe(false);
    expect(canInviteRole(Role.PROPERTY_MANAGER, Role.PROPERTY_MANAGER)).toBe(false);
    expect(canInviteRole(Role.PROPERTY_MANAGER, Role.ACCOUNTANT)).toBe(false);
    expect(canInviteRole(Role.PROPERTY_MANAGER, Role.APPLICANT)).toBe(false);
  });

  it('denies all other roles from inviting anyone', () => {
    for (const requester of [
      Role.ACCOUNTANT,
      Role.OWNER,
      Role.TENANT,
      Role.VENDOR,
      Role.APPLICANT,
    ]) {
      expect(canInviteRole(requester, Role.TENANT)).toBe(false);
    }
  });
});

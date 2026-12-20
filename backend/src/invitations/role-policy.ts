import { Role } from '@prisma/client';

const PROPERTY_MANAGER_INVITABLE_ROLES = new Set<Role>([Role.OWNER, Role.TENANT, Role.VENDOR]);

export function canInviteRole(requesterRole: Role, targetRole: Role): boolean {
  if (requesterRole === Role.ADMIN) {
    return true;
  }

  if (requesterRole === Role.PROPERTY_MANAGER) {
    return PROPERTY_MANAGER_INVITABLE_ROLES.has(targetRole);
  }

  return false;
}

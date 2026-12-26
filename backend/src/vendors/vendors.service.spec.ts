import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MaintenanceCategory, Role, UserStatus, WorkOrderStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common';
import { InvitationsService } from '../invitations/invitations.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { VendorsService } from './vendors.service';

const admin: AuthenticatedUser = {
  id: 'admin-1',
  email: 'a@example.com',
  role: Role.ADMIN,
  status: UserStatus.ACTIVE,
};
const vendorUser: AuthenticatedUser = {
  id: 'vu-1',
  email: 'v@example.com',
  role: Role.VENDOR,
  status: UserStatus.ACTIVE,
};

describe('VendorsService', () => {
  const txMock = {
    user: { create: jest.fn() },
    vendor: { create: jest.fn(), update: jest.fn() },
  };
  const prismaMock = {
    user: { findUnique: jest.fn() },
    vendor: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    workOrder: { count: jest.fn(), findMany: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };
  const invitationsMock = { createInvitation: jest.fn() };
  const auditMock = { log: jest.fn() };
  const mailMock = { sendInvitationEmail: jest.fn().mockResolvedValue(true) };
  const configMock = { get: jest.fn().mockReturnValue('http://localhost:5173') };

  let service: VendorsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new VendorsService(
      prismaMock as unknown as PrismaService,
      invitationsMock as unknown as InvitationsService,
      auditMock as unknown as AuditService,
      mailMock as unknown as MailService,
      configMock as unknown as ConfigService,
    );
  });

  it('creates a phone-only vendor without user login or email', async () => {
    txMock.vendor.create.mockResolvedValueOnce({
      id: 'v-1',
      userId: null,
      name: 'FreshTurn',
      category: MaintenanceCategory.CLEANING,
    });

    const res = await service.create(
      { name: 'FreshTurn', category: MaintenanceCategory.CLEANING, phone: '+15550001' },
      admin,
    );

    expect(res.vendor.userId).toBeNull();
    expect(txMock.user.create).not.toHaveBeenCalled();
    expect(invitationsMock.createInvitation).not.toHaveBeenCalled();
    expect(mailMock.sendInvitationEmail).not.toHaveBeenCalled();
  });

  it('rejects inviteToPortal without email', async () => {
    await expect(
      service.create(
        { name: 'NoEmail', category: MaintenanceCategory.PLUMBING, inviteToPortal: true },
        admin,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects deleting a vendor with open work orders', async () => {
    prismaMock.vendor.findFirst.mockResolvedValueOnce({ id: 'v-1', name: 'FlowRight' });
    prismaMock.workOrder.count.mockResolvedValueOnce(2);

    await expect(service.softDelete('v-1', admin)).rejects.toThrow(ConflictException);
  });

  it('restricts VENDOR role to updating only their own contact fields', async () => {
    prismaMock.vendor.findFirst.mockResolvedValueOnce({
      id: 'v-1',
      userId: 'vu-1',
      name: 'FlowRight',
      category: MaintenanceCategory.PLUMBING,
      isActive: true,
    });

    await expect(service.update('v-1', { isActive: false }, vendorUser)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('computes vendor performance metrics cleanly', async () => {
    prismaMock.vendor.findFirst.mockResolvedValueOnce({
      id: 'v-1',
      name: 'FlowRight',
      averageRating: '4.50',
      ratingCount: 2,
    });
    const t0 = new Date('2026-12-01T10:00:00Z');
    const t1 = new Date('2026-12-01T14:00:00Z'); // 4h
    prismaMock.workOrder.findMany.mockResolvedValueOnce([
      { status: WorkOrderStatus.CLOSED, assignedAt: t0, completedAt: t1, actualCost: 20000 },
      { status: WorkOrderStatus.COMPLETED, assignedAt: t0, completedAt: t1, actualCost: 10001 },
      { status: WorkOrderStatus.ASSIGNED, assignedAt: t0, completedAt: null, actualCost: null },
    ]);

    const perf = await service.getPerformance('v-1');
    expect(perf.jobsCompleted).toBe(2);
    expect(perf.averageCompletionHours).toBe(4);
    expect(perf.averageCost).toBe(15001); // round_half_up(30001 / 2)
    expect(perf.averageRating).toBe(4.5);
    expect(perf.jobsByStatus.ASSIGNED).toBe(1);
  });
});

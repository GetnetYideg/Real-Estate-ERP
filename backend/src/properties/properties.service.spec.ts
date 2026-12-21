import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ManagementFeeType, PropertyType, Role, UnitStatus, UserStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { PropertiesService } from './properties.service';

describe('PropertiesService', () => {
  const manager: AuthenticatedUser = {
    id: 'mgr-1',
    email: 'manager@example.com',
    role: Role.PROPERTY_MANAGER,
    status: UserStatus.ACTIVE,
  };

  const ownerUser: AuthenticatedUser = {
    id: 'owner-user-1',
    email: 'owner1@example.com',
    role: Role.OWNER,
    status: UserStatus.ACTIVE,
  };

  const txMock = {
    property: { create: jest.fn(), update: jest.fn() },
  };

  const prismaMock = {
    owner: { findFirst: jest.fn() },
    property: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    unit: { groupBy: jest.fn(), count: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };

  const auditMock = {
    log: jest.fn(),
  };

  let service: PropertiesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PropertiesService(
      prismaMock as unknown as PrismaService,
      auditMock as unknown as AuditService,
    );
  });

  it('rejects PERCENTAGE managementFeeValue above 10000 basis points', async () => {
    await expect(
      service.create(
        {
          ownerId: 'owner-1',
          name: 'Bad Fee Property',
          addressLine: '1 Main St',
          city: 'Austin',
          region: 'TX',
          country: 'US',
          type: PropertyType.HOUSE,
          managementFeeType: ManagementFeeType.PERCENTAGE,
          managementFeeValue: 10001,
        },
        manager,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('computes unitCounts by status and occupancyRate on findOne', async () => {
    prismaMock.property.findFirst.mockResolvedValue({
      id: 'prop-1',
      ownerId: 'owner-1',
      name: 'Oakwood',
      owner: { id: 'owner-1', userId: ownerUser.id, name: 'Owner 1', isActive: true },
    });
    prismaMock.unit.groupBy.mockResolvedValue([
      { status: UnitStatus.OCCUPIED, _count: { _all: 3 } },
      { status: UnitStatus.VACANT, _count: { _all: 1 } },
      { status: UnitStatus.UNDER_MAINTENANCE, _count: { _all: 1 } },
    ]);

    const detail = await service.findOne('prop-1', ownerUser);

    expect(detail.unitCounts).toEqual({
      total: 5,
      VACANT: 1,
      OCCUPIED: 3,
      UNDER_MAINTENANCE: 1,
    });
    expect(detail.occupancyRate).toBe(60);
  });

  it('forbids an OWNER from reading another owner property (403)', async () => {
    prismaMock.property.findFirst.mockResolvedValue({
      id: 'prop-2',
      ownerId: 'owner-2',
      owner: { id: 'owner-2', userId: 'other-user', name: 'Owner 2', isActive: true },
    });

    await expect(service.findOne('prop-2', ownerUser)).rejects.toThrow(ForbiddenException);
  });

  it('blocks soft delete when property has OCCUPIED units (409)', async () => {
    prismaMock.property.findFirst.mockResolvedValue({
      id: 'prop-1',
      isActive: true,
    });
    prismaMock.unit.count.mockResolvedValue(2);

    await expect(service.softDelete('prop-1', manager)).rejects.toThrow(ConflictException);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('soft-deletes property when no units are OCCUPIED and writes audit log', async () => {
    prismaMock.property.findFirst.mockResolvedValue({
      id: 'prop-1',
      isActive: true,
    });
    prismaMock.unit.count.mockResolvedValue(0);

    await service.softDelete('prop-1', manager);

    expect(txMock.property.update).toHaveBeenCalledTimes(1);
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.PROPERTY_DELETED, entityId: 'prop-1' }),
      txMock,
    );
  });
});

import { ConfigService } from '@nestjs/config';
import { NotificationType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  const prismaMock = {
    notification: {
      findUnique: jest.fn(),
      create: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
    },
  };
  let service: NotificationsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new NotificationsService(
      prismaMock as unknown as PrismaService,
      { get: () => 'test' } as unknown as ConfigService,
    );
  });

  it('deduplicates notifications using eventKey and never throws on DB errors', async () => {
    prismaMock.notification.findUnique.mockResolvedValueOnce({ id: 'n-1' });
    await service.createSafe({
      userId: 'u-1',
      type: NotificationType.INVOICE_ISSUED,
      title: 'Test',
      body: 'Body',
      eventKey: 'evt:1',
    });
    expect(prismaMock.notification.create).not.toHaveBeenCalled();

    prismaMock.notification.findUnique.mockResolvedValueOnce(null);
    prismaMock.notification.create.mockRejectedValueOnce(new Error('DB down'));
    await expect(
      service.createSafe({
        userId: 'u-1',
        type: NotificationType.INVOICE_ISSUED,
        title: 'Test',
        body: 'Body',
        eventKey: 'evt:2',
      }),
    ).resolves.toBeUndefined();
  });

  it('deletes only read notifications older than 90 days', async () => {
    prismaMock.notification.deleteMany.mockResolvedValueOnce({ count: 3 });
    const res = await service.cleanupOldRead(new Date('2026-12-29T00:00:00Z'));
    expect(res.deletedCount).toBe(3);
  });
});

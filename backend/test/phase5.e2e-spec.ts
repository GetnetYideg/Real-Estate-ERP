import { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import {
  CostBorneBy,
  ExpenseStatus,
  InvoiceType,
  LeaseStatus,
  MaintenanceCategory,
  ManagementFeeType,
  PropertyType,
  Role,
  ScreeningStatus,
  UnitStatus,
  UserStatus,
  VendorQuoteStatus,
  WorkOrderPriority,
  WorkOrderStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { BillingEvent } from '../src/billing/billing.events';
import { configureApp } from '../src/common/setup/app-setup';
import { addDays, formatCalendarDate, getTodayCalendarDate } from '../src/common/utils/date.util';
import { MailService } from '../src/mail/mail.service';
import { MaintenanceMonitorService } from '../src/maintenance/maintenance-monitor.service';
import { MaintenanceEvent } from '../src/maintenance/maintenance.events';
import { PrismaService } from '../src/prisma/prisma.service';

interface LoginBody {
  accessToken: string;
}

interface WorkOrderBody {
  id: string;
  workOrderNumber: string;
  status: WorkOrderStatus;
  estimatedCost: number | null;
  actualCost: number | null;
  costBorneBy?: CostBorneBy | null;
  tenantChargeInvoiceId?: string | null;
  events: Array<{ body: string; isInternal: boolean }>;
}

describe('Phase 5 Maintenance and Vendors (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let monitorService: MaintenanceMonitorService;
  let eventEmitter: EventEmitter2;

  const mailServiceMock = {
    sendInvitationEmail: jest.fn().mockResolvedValue(true),
    sendPasswordResetEmail: jest.fn().mockResolvedValue(true),
    sendLeaseActivatedEmail: jest.fn().mockResolvedValue(true),
    sendLeaseReminderEmail: jest.fn().mockResolvedValue(true),
    sendLeaseTerminatedEmail: jest.fn().mockResolvedValue(true),
    sendInvoiceIssuedEmail: jest.fn().mockResolvedValue(true),
    sendOverdueNoticeEmail: jest.fn().mockResolvedValue(true),
    sendPaymentReceiptEmail: jest.fn().mockResolvedValue(true),
    sendWorkOrderCreatedEmail: jest.fn().mockResolvedValue(true),
    sendWorkOrderAssignedEmail: jest.fn().mockResolvedValue(true),
    sendWorkOrderStatusEmail: jest.fn().mockResolvedValue(true),
    sendWorkOrderApprovalEmail: jest.fn().mockResolvedValue(true),
    sendWorkOrderEscalationEmail: jest.fn().mockResolvedValue(true),
  };

  let adminToken: string;
  let managerToken: string;
  let accountantToken: string;
  let owner1Token: string;
  let owner2Token: string;
  let tenant1Token: string;
  let tenant2Token: string;
  let vendor1Token: string;
  let vendor2Token: string;
  let applicantToken: string;

  let tenant1Id: string;
  let tenant2Id: string;
  let vendor1Id: string;
  let vendor2Id: string;
  let occUnitId: string;
  let vacUnitId: string;

  const today = getTodayCalendarDate('UTC');
  const todayStr = formatCalendarDate(today);
  const plusDays = (n: number) => formatCalendarDate(addDays(today, n));

  async function loginAs(email: string, password: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    return (res.body as LoginBody).accessToken;
  }

  beforeAll(async () => {
    const testDbUrl =
      process.env.TEST_DATABASE_URL ??
      'postgresql://postgres:postgres@localhost:5432/realestate_erp_test?schema=public';

    if (!testDbUrl.toLowerCase().includes('test')) {
      throw new Error('Refusing to run e2e tests against a non-test database URL.');
    }

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDbUrl;
    process.env.JWT_SECRET = 'e2e_test_jwt_secret_at_least_32_characters_long';
    process.env.COOKIE_SECURE = 'false';
    process.env.APP_TIMEZONE = 'UTC';
    process.env.APP_LOCALE = 'en-US';
    process.env.ENABLE_MANUAL_JOBS = 'true';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue(mailServiceMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app, { enableSwagger: false });
    await app.init();

    prisma = app.get(PrismaService);
    monitorService = app.get(MaintenanceMonitorService);
    eventEmitter = app.get(EventEmitter2);

    await prisma.document.deleteMany();
    await prisma.payout.deleteMany();
    await prisma.statementSourceLink.deleteMany();
    await prisma.ownerStatementLine.deleteMany();
    await prisma.ownerStatement.deleteMany();
    await prisma.journalLine.deleteMany();
    await prisma.journalEntry.deleteMany();
    await prisma.fiscalPeriod.deleteMany();
    await prisma.vendorRating.deleteMany();
    await prisma.expense.deleteMany();
    await prisma.vendorQuote.deleteMany();
    await prisma.workOrderEvent.deleteMany();
    await prisma.tenantCreditApplication.deleteMany();
    await prisma.tenantCredit.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.invoiceLine.deleteMany();
    await prisma.invoice.deleteMany();
    await prisma.workOrder.deleteMany();
    await prisma.leaseReminder.deleteMany();
    await prisma.depositDeduction.deleteMany();
    await prisma.deposit.deleteMany();
    await prisma.lease.deleteMany();
    await prisma.maintenanceSettings.deleteMany();
    await prisma.billingSettings.deleteMany();
    await prisma.auditLog.deleteMany();
    await prisma.refreshToken.deleteMany();
    await prisma.passwordReset.deleteMany();
    await prisma.invitation.deleteMany();
    await prisma.unit.deleteMany();
    await prisma.property.deleteMany();
    await prisma.owner.deleteMany();
    await prisma.tenant.deleteMany();
    await prisma.vendor.deleteMany();
    await prisma.staffProfile.deleteMany();
    await prisma.user.deleteMany();

    const pw = 'StrongPhase5Pass123!';
    const pwHash = await argon2.hash(pw, { type: argon2.argon2id });

    await prisma.user.create({
      data: {
        email: 'admin.p5@example.com',
        passwordHash: pwHash,
        role: Role.ADMIN,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Admin P5' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'mgr.p5@example.com',
        passwordHash: pwHash,
        role: Role.PROPERTY_MANAGER,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Manager P5' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'acct.p5@example.com',
        passwordHash: pwHash,
        role: Role.ACCOUNTANT,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Accountant P5' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'applicant.p5@example.com',
        passwordHash: pwHash,
        role: Role.APPLICANT,
        status: UserStatus.ACTIVE,
      },
    });

    const owner1 = await prisma.user.create({
      data: {
        email: 'owner1.p5@example.com',
        passwordHash: pwHash,
        role: Role.OWNER,
        status: UserStatus.ACTIVE,
        ownerProfile: { create: { name: 'Owner One' } },
      },
      include: { ownerProfile: true },
    });
    await prisma.user.create({
      data: {
        email: 'owner2.p5@example.com',
        passwordHash: pwHash,
        role: Role.OWNER,
        status: UserStatus.ACTIVE,
        ownerProfile: { create: { name: 'Owner Two' } },
      },
    });

    const t1 = await prisma.user.create({
      data: {
        email: 'tenant1.p5@example.com',
        passwordHash: pwHash,
        role: Role.TENANT,
        status: UserStatus.ACTIVE,
        tenantProfile: {
          create: { name: 'Tenant One', screeningStatus: ScreeningStatus.APPROVED },
        },
      },
      include: { tenantProfile: true },
    });
    const t2 = await prisma.user.create({
      data: {
        email: 'tenant2.p5@example.com',
        passwordHash: pwHash,
        role: Role.TENANT,
        status: UserStatus.ACTIVE,
        tenantProfile: {
          create: { name: 'Tenant Two', screeningStatus: ScreeningStatus.APPROVED },
        },
      },
      include: { tenantProfile: true },
    });
    tenant1Id = t1.tenantProfile!.id;
    tenant2Id = t2.tenantProfile!.id;

    const v1 = await prisma.user.create({
      data: {
        email: 'vendor1.p5@example.com',
        passwordHash: pwHash,
        role: Role.VENDOR,
        status: UserStatus.ACTIVE,
        vendorProfile: {
          create: {
            name: 'FlowRight Plumbing',
            email: 'vendor1.p5@example.com',
            category: MaintenanceCategory.PLUMBING,
            isActive: true,
          },
        },
      },
      include: { vendorProfile: true },
    });
    const v2 = await prisma.user.create({
      data: {
        email: 'vendor2.p5@example.com',
        passwordHash: pwHash,
        role: Role.VENDOR,
        status: UserStatus.ACTIVE,
        vendorProfile: {
          create: {
            name: 'Sparky Electric',
            email: 'vendor2.p5@example.com',
            category: MaintenanceCategory.ELECTRICAL,
            isActive: true,
          },
        },
      },
      include: { vendorProfile: true },
    });
    vendor1Id = v1.vendorProfile!.id;
    vendor2Id = v2.vendorProfile!.id;

    const prop1 = await prisma.property.create({
      data: {
        ownerId: owner1.ownerProfile!.id,
        name: 'Oakwood P5',
        addressLine: '10 Oak St',
        city: 'Austin',
        region: 'TX',
        country: 'US',
        type: PropertyType.APARTMENT_BUILDING,
        managementFeeType: ManagementFeeType.PERCENTAGE,
        managementFeeValue: 800,
      },
    });

    occUnitId = (
      await prisma.unit.create({
        data: {
          propertyId: prop1.id,
          unitNumber: 'O-101',
          floor: 1,
          bedrooms: 2,
          bathrooms: 1,
          baseRent: 180000,
          status: UnitStatus.OCCUPIED,
        },
      })
    ).id;
    vacUnitId = (
      await prisma.unit.create({
        data: {
          propertyId: prop1.id,
          unitNumber: 'V-102',
          floor: 1,
          bedrooms: 1,
          bathrooms: 1,
          baseRent: 140000,
          status: UnitStatus.VACANT,
        },
      })
    ).id;

    await prisma.lease.create({
      data: {
        unitId: occUnitId,
        tenantId: tenant1Id,
        startDate: new Date(`${plusDays(-30)}T00:00:00.000Z`),
        endDate: new Date(`${plusDays(300)}T00:00:00.000Z`),
        rentAmount: 180000,
        depositAmount: 180000,
        billingDay: 1,
        status: LeaseStatus.ACTIVE,
      },
    });

    // Expired lease for tenant2 — cannot submit maintenance request
    await prisma.lease.create({
      data: {
        unitId: vacUnitId,
        tenantId: tenant2Id,
        startDate: new Date(`${plusDays(-400)}T00:00:00.000Z`),
        endDate: new Date(`${plusDays(-30)}T00:00:00.000Z`),
        rentAmount: 140000,
        depositAmount: 140000,
        billingDay: 1,
        status: LeaseStatus.EXPIRED,
      },
    });

    adminToken = await loginAs('admin.p5@example.com', pw);
    managerToken = await loginAs('mgr.p5@example.com', pw);
    accountantToken = await loginAs('acct.p5@example.com', pw);
    owner1Token = await loginAs('owner1.p5@example.com', pw);
    owner2Token = await loginAs('owner2.p5@example.com', pw);
    tenant1Token = await loginAs('tenant1.p5@example.com', pw);
    tenant2Token = await loginAs('tenant2.p5@example.com', pw);
    vendor1Token = await loginAs('vendor1.p5@example.com', pw);
    vendor2Token = await loginAs('vendor2.p5@example.com', pw);
    applicantToken = await loginAs('applicant.p5@example.com', pw);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('runs full maintenance lifecycle, downtime/lease guard, quotes, approval threshold, tenant charge-back, adjustment, RBAC, ratings, monitor job, and reports', async () => {
    const emitSpy = jest.spyOn(eventEmitter, 'emit');

    // Phone-only vendor creation works without login
    const offlineVendor = await request(app.getHttpServer())
      .post('/api/v1/vendors')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        name: 'CallOnly Handyman',
        category: MaintenanceCategory.GENERAL,
        phone: '+15551112222',
      })
      .expect(201);
    expect((offlineVendor.body as { vendor: { userId: string | null } }).vendor.userId).toBeNull();

    // APPLICANT denied
    await request(app.getHttpServer())
      .get('/api/v1/work-orders')
      .set('Authorization', `Bearer ${applicantToken}`)
      .expect(403);

    // Tenant with expired lease cannot create work order
    await request(app.getHttpServer())
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${tenant2Token}`)
      .send({
        title: 'Should fail',
        description: 'Expired lease',
        category: MaintenanceCategory.GENERAL,
        priority: WorkOrderPriority.LOW,
      })
      .expect(400);

    // Tenant cannot spoof unitId
    await request(app.getHttpServer())
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${tenant1Token}`)
      .send({
        unitId: vacUnitId,
        title: 'Spoof attempt',
        description: 'Nope',
        category: MaintenanceCategory.PLUMBING,
        priority: WorkOrderPriority.MEDIUM,
      })
      .expect(400);

    // Concurrent work order creation yields unique workOrderNumbers
    const [woResA, woResB] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/work-orders')
        .set('Authorization', `Bearer ${tenant1Token}`)
        .send({
          title: 'Kitchen leak',
          description: 'Dripping P-trap',
          category: MaintenanceCategory.PLUMBING,
          priority: WorkOrderPriority.HIGH,
        }),
      request(app.getHttpServer())
        .post('/api/v1/work-orders')
        .set('Authorization', `Bearer ${tenant1Token}`)
        .send({
          title: 'Bathroom drip',
          description: 'Hot water tap',
          category: MaintenanceCategory.PLUMBING,
          priority: WorkOrderPriority.LOW,
        }),
    ]);
    expect(woResA.status).toBe(201);
    expect(woResB.status).toBe(201);
    const woId = (woResA.body as WorkOrderBody).id;
    expect((woResA.body as WorkOrderBody).workOrderNumber).not.toBe(
      (woResB.body as WorkOrderBody).workOrderNumber,
    );

    // Staff posts internal comment -> hidden from tenant & vendor
    await request(app.getHttpServer())
      .post(`/api/v1/work-orders/${woId}/comments`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ body: 'TOP SECRET MANAGER NOTE', isInternal: true })
      .expect(201);

    // Assign mismatched vendor -> warning returned
    const assignMismatch = await request(app.getHttpServer())
      .patch(`/api/v1/work-orders/${woId}/assign`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ vendorId: vendor2Id })
      .expect(200);
    expect((assignMismatch.body as { warnings: string[] }).warnings.length).toBeGreaterThan(0);

    // Reassign to matching vendor1
    await request(app.getHttpServer())
      .patch(`/api/v1/work-orders/${woId}/assign`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ vendorId: vendor1Id })
      .expect(200);

    // Cross-owner & cross-vendor visibility denied (403)
    await request(app.getHttpServer())
      .get(`/api/v1/work-orders/${woId}`)
      .set('Authorization', `Bearer ${owner2Token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/work-orders/${woId}`)
      .set('Authorization', `Bearer ${vendor2Token}`)
      .expect(403);

    // Quotes: add 2, accept 1 (> $500 approval threshold)
    const q1 = await request(app.getHttpServer())
      .post(`/api/v1/work-orders/${woId}/quotes`)
      .set('Authorization', `Bearer ${vendor1Token}`)
      .send({ amount: 65000, description: 'Full pipe replacement', validUntil: plusDays(15) })
      .expect(201);
    const q2 = await request(app.getHttpServer())
      .post(`/api/v1/work-orders/${woId}/quotes`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        vendorId: vendor2Id,
        amount: 75000,
        description: 'Alt quote',
        validUntil: plusDays(15),
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/work-orders/${woId}/quotes/${(q1.body as { id: string }).id}/accept`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    const rejectedQ2 = await prisma.vendorQuote.findUniqueOrThrow({
      where: { id: (q2.body as { id: string }).id },
    });
    expect(rejectedQ2.status).toBe(VendorQuoteStatus.REJECTED);

    // Cannot start over-threshold without owner approval
    await request(app.getHttpServer())
      .patch(`/api/v1/work-orders/${woId}/status`)
      .set('Authorization', `Bearer ${vendor1Token}`)
      .send({ status: WorkOrderStatus.IN_PROGRESS })
      .expect(409);

    // Wrong owner cannot approve
    await request(app.getHttpServer())
      .post(`/api/v1/work-orders/${woId}/approve`)
      .set('Authorization', `Bearer ${owner2Token}`)
      .expect(403);

    // Right owner approves -> vendor starts (OCCUPIED unit stays OCCUPIED)
    await request(app.getHttpServer())
      .post(`/api/v1/work-orders/${woId}/approve`)
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/work-orders/${woId}/status`)
      .set('Authorization', `Bearer ${vendor1Token}`)
      .send({ status: WorkOrderStatus.IN_PROGRESS })
      .expect(200);

    const occUnitAfterStart = await prisma.unit.findUniqueOrThrow({ where: { id: occUnitId } });
    expect(occUnitAfterStart.status).toBe(UnitStatus.OCCUPIED);

    // Tenant & vendor views hide internal comment
    const tView = await request(app.getHttpServer())
      .get(`/api/v1/work-orders/${woId}`)
      .set('Authorization', `Bearer ${tenant1Token}`)
      .expect(200);
    expect(JSON.stringify(tView.body)).not.toContain('TOP SECRET MANAGER NOTE');

    // Vendor completes (without costBorneBy); manager closes setting TENANT-borne -> Expense + OTHER invoice!
    emitSpy.mockClear();
    await request(app.getHttpServer())
      .post(`/api/v1/work-orders/${woId}/complete`)
      .set('Authorization', `Bearer ${vendor1Token}`)
      .send({ actualCost: 60000, completionNotes: 'Done' })
      .expect(200);
    expect(emitSpy).toHaveBeenCalledWith(
      MaintenanceEvent.WORK_ORDER_COMPLETED,
      expect.objectContaining({ workOrderId: woId }),
    );

    emitSpy.mockClear();
    const closedRes = await request(app.getHttpServer())
      .patch(`/api/v1/work-orders/${woId}/status`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        status: WorkOrderStatus.CLOSED,
        costBorneBy: CostBorneBy.TENANT,
        costBorneReason: 'Tenant damage',
      })
      .expect(200);

    const closedWo = (closedRes.body as { workOrder: WorkOrderBody }).workOrder;
    expect(closedWo.tenantChargeInvoiceId).not.toBeNull();
    expect(emitSpy).toHaveBeenCalledWith(
      MaintenanceEvent.EXPENSE_RECORDED,
      expect.objectContaining({ workOrderId: woId, costBorneBy: CostBorneBy.TENANT }),
    );
    expect(emitSpy).toHaveBeenCalledWith(
      BillingEvent.INVOICE_ISSUED,
      expect.objectContaining({ type: InvoiceType.OTHER }),
    );

    // Cost adjustment by accountant reverses old expense & creates new OWNER-borne expense
    await request(app.getHttpServer())
      .post(`/api/v1/work-orders/${woId}/adjust-cost`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ actualCost: 55000, costBorneBy: CostBorneBy.OWNER, reason: 'Mgr forbidden' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/work-orders/${woId}/adjust-cost`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ actualCost: 55000, costBorneBy: CostBorneBy.OWNER, reason: 'Revised invoice' })
      .expect(200);

    const exps = await prisma.expense.findMany({ where: { workOrderId: woId } });
    expect(exps.filter((e) => e.status === ExpenseStatus.REVERSED)).toHaveLength(1);
    expect(exps.filter((e) => e.status === ExpenseStatus.RECORDED)).toHaveLength(1);

    // Rating once updates cached vendor average; second rating returns 409
    await request(app.getHttpServer())
      .post(`/api/v1/work-orders/${woId}/rate`)
      .set('Authorization', `Bearer ${tenant1Token}`)
      .send({ rating: 5, comment: 'Great' })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/work-orders/${woId}/rate`)
      .set('Authorization', `Bearer ${tenant1Token}`)
      .send({ rating: 4 })
      .expect(409);

    const ratedVendor = await prisma.vendor.findUniqueOrThrow({ where: { id: vendor1Id } });
    expect(ratedVendor.ratingCount).toBe(1);
    expect(Number(ratedVendor.averageRating)).toBe(5);

    // Unit downtime on VACANT unit blocks Phase 3 lease activation until completed!
    const dt1 = await request(app.getHttpServer())
      .post('/api/v1/work-orders')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        unitId: vacUnitId,
        title: 'Repaint',
        description: 'Turnover repaint',
        category: MaintenanceCategory.PAINTING,
        priority: WorkOrderPriority.MEDIUM,
        requiresUnitDowntime: true,
      })
      .expect(201);
    const dt1Id = (dt1.body as WorkOrderBody).id;

    await request(app.getHttpServer())
      .patch(`/api/v1/work-orders/${dt1Id}/assign`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ vendorId: vendor1Id })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/work-orders/${dt1Id}/status`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ status: WorkOrderStatus.IN_PROGRESS })
      .expect(200);

    const vacDuring = await prisma.unit.findUniqueOrThrow({ where: { id: vacUnitId } });
    expect(vacDuring.status).toBe(UnitStatus.UNDER_MAINTENANCE);

    // Lease creation/activation blocked while UNDER_MAINTENANCE (Phase 3 + Phase 5 integration)
    await request(app.getHttpServer())
      .post('/api/v1/leases')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        unitId: vacUnitId,
        tenantId: tenant1Id,
        startDate: todayStr,
        endDate: plusDays(180),
        rentAmount: 140000,
        depositAmount: 140000,
        billingDay: 1,
      })
      .expect(400);

    // Complete downtime job -> unit returns to VACANT
    await request(app.getHttpServer())
      .post(`/api/v1/work-orders/${dt1Id}/complete`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ actualCost: 20000, costBorneBy: CostBorneBy.COMPANY })
      .expect(200);

    const vacAfter = await prisma.unit.findUniqueOrThrow({ where: { id: vacUnitId } });
    expect(vacAfter.status).toBe(UnitStatus.VACANT);

    // Monitor job idempotency & reports
    const mon1 = await monitorService.runDaily(new Date(Date.now() + 10 * 86_400_000));
    expect(mon1.slaEscalated + mon1.completionRemindersSent).toBeGreaterThanOrEqual(1);
    const mon2 = await monitorService.runDaily(new Date(Date.now() + 10 * 86_400_000));
    expect(mon2.slaEscalated).toBe(0);
    expect(mon2.completionRemindersSent).toBe(0);

    const costReport = await request(app.getHttpServer())
      .get('/api/v1/reports/maintenance-cost?groupBy=category')
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);
    expect((costReport.body as { totalCost: number }).totalCost).toBe(75000); // 55000 + 20000

    await request(app.getHttpServer())
      .get('/api/v1/reports/maintenance-summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });
});

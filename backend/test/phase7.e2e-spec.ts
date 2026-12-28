import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  CostBorneBy,
  InvoiceType,
  LateFeeOwnership,
  LeaseStatus,
  MaintenanceCategory,
  ManagementFeeType,
  PaymentMethod,
  PropertyType,
  Role,
  ScreeningStatus,
  UnitStatus,
  UserStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import request from 'supertest';
import { App } from 'supertest/types';
import { AccountsService } from '../src/accounting/accounts.service';
import { PostingService } from '../src/accounting/posting.service';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/common/setup/app-setup';
import { UTF8_BOM } from '../src/common/utils/csv.util';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';

interface LoginBody {
  accessToken: string;
}

describe('Phase 7 Dashboard and Reports (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let accountsService: AccountsService;
  let postingService: PostingService;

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
    sendOwnerStatementFinalizedEmail: jest.fn().mockResolvedValue(true),
  };

  let adminToken: string;
  let accountantToken: string;
  let managerToken: string;
  let owner1Token: string;
  let owner2Token: string;
  let tenantToken: string;
  let vendorToken: string;
  let applicantToken: string;

  let owner1Id: string;
  let prop1Id: string;
  let prop2Id: string;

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
    accountsService = app.get(AccountsService);
    postingService = app.get(PostingService);

    await prisma.dashboardSettings.deleteMany();
    await prisma.document.deleteMany();
    await prisma.payout.deleteMany();
    await prisma.statementSourceLink.deleteMany();
    await prisma.ownerStatementLine.deleteMany();
    await prisma.ownerStatement.deleteMany();
    await prisma.$executeRawUnsafe('TRUNCATE TABLE "journal_lines", "journal_entries" CASCADE');
    await prisma.fiscalPeriod.deleteMany();
    await prisma.account.deleteMany();
    await prisma.accountingSettings.deleteMany();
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

    await prisma.accountingSettings.create({
      data: { id: 'default', lateFeeOwnership: LateFeeOwnership.COMPANY },
    });
    await accountsService.ensureSystemAccounts();

    const pw = 'StrongPhase7Pass123!';
    const pwHash = await argon2.hash(pw, { type: argon2.argon2id });

    await prisma.user.create({
      data: {
        email: 'admin.p7@example.com',
        passwordHash: pwHash,
        role: Role.ADMIN,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Admin P7' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'acct.p7@example.com',
        passwordHash: pwHash,
        role: Role.ACCOUNTANT,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Acct P7' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'mgr.p7@example.com',
        passwordHash: pwHash,
        role: Role.PROPERTY_MANAGER,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Mgr P7' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'vendor.p7@example.com',
        passwordHash: pwHash,
        role: Role.VENDOR,
        status: UserStatus.ACTIVE,
        vendorProfile: { create: { name: 'Vendor P7', category: MaintenanceCategory.PLUMBING } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'app.p7@example.com',
        passwordHash: pwHash,
        role: Role.APPLICANT,
        status: UserStatus.ACTIVE,
      },
    });

    const o1 = await prisma.user.create({
      data: {
        email: 'o1.p7@example.com',
        passwordHash: pwHash,
        role: Role.OWNER,
        status: UserStatus.ACTIVE,
        ownerProfile: { create: { name: 'Owner One' } },
      },
      include: { ownerProfile: true },
    });
    const o2 = await prisma.user.create({
      data: {
        email: 'o2.p7@example.com',
        passwordHash: pwHash,
        role: Role.OWNER,
        status: UserStatus.ACTIVE,
        ownerProfile: { create: { name: 'Owner Two' } },
      },
      include: { ownerProfile: true },
    });
    owner1Id = o1.ownerProfile!.id;

    const t1 = await prisma.user.create({
      data: {
        email: 't1.p7@example.com',
        passwordHash: pwHash,
        role: Role.TENANT,
        status: UserStatus.ACTIVE,
        tenantProfile: {
          create: { name: '=EVIL() Tenant', screeningStatus: ScreeningStatus.APPROVED },
        },
      },
      include: { tenantProfile: true },
    });

    const p1 = await prisma.property.create({
      data: {
        ownerId: owner1Id,
        name: 'Oakwood P7',
        addressLine: '1 Oak St',
        city: 'Austin',
        region: 'TX',
        country: 'US',
        type: PropertyType.APARTMENT_BUILDING,
        managementFeeType: ManagementFeeType.PERCENTAGE,
        managementFeeValue: 1000,
      },
    });
    const p2 = await prisma.property.create({
      data: {
        ownerId: o2.ownerProfile!.id,
        name: 'Cedar P7',
        addressLine: '2 Cedar St',
        city: 'Austin',
        region: 'TX',
        country: 'US',
        type: PropertyType.APARTMENT_BUILDING,
        managementFeeType: ManagementFeeType.PERCENTAGE,
        managementFeeValue: 1000,
      },
    });
    prop1Id = p1.id;
    prop2Id = p2.id;

    const u1 = await prisma.unit.create({
      data: {
        propertyId: prop1Id,
        unitNumber: '101',
        floor: 1,
        bedrooms: 2,
        bathrooms: 1,
        baseRent: 200000,
        status: UnitStatus.OCCUPIED,
      },
    });

    const lease = await prisma.lease.create({
      data: {
        unitId: u1.id,
        tenantId: t1.tenantProfile!.id,
        startDate: new Date('2026-11-01T00:00:00.000Z'),
        endDate: new Date('2027-10-31T00:00:00.000Z'),
        rentAmount: 200000,
        depositAmount: 200000,
        billingDay: 1,
        status: LeaseStatus.ACTIVE,
      },
    });

    const inv = await prisma.invoice.create({
      data: {
        invoiceNumber: 'INV-P7-001',
        leaseId: lease.id,
        periodStart: new Date('2026-12-01T00:00:00.000Z'),
        periodEnd: new Date('2026-12-31T00:00:00.000Z'),
        issueDate: new Date('2026-12-01T00:00:00.000Z'),
        dueDate: new Date('2026-12-01T00:00:00.000Z'),
        amount: 200000,
        totalAmount: 200000,
        paidAmount: 200000,
        balance: 0,
        status: 'PAID',
        type: InvoiceType.RENT,
      },
    });
    const pay = await prisma.payment.create({
      data: {
        invoiceId: inv.id,
        tenantId: t1.tenantProfile!.id,
        amount: 200000,
        method: PaymentMethod.BANK_TRANSFER,
        paidAt: new Date('2026-12-05T00:00:00.000Z'),
        receiptNumber: 'RCP-P7-001',
      },
    });
    const exp = await prisma.expense.create({
      data: {
        propertyId: prop1Id,
        unitId: u1.id,
        category: MaintenanceCategory.PLUMBING,
        description: 'Sink fix',
        amount: 25000,
        expenseDate: new Date('2026-12-10T00:00:00.000Z'),
        costBorneBy: CostBorneBy.OWNER,
      },
    });

    await postingService.postInvoiceIssued(inv.id);
    await postingService.postPaymentRecorded(pay.id);
    await postingService.postExpenseRecorded(exp.id);

    adminToken = await loginAs('admin.p7@example.com', pw);
    accountantToken = await loginAs('acct.p7@example.com', pw);
    managerToken = await loginAs('mgr.p7@example.com', pw);
    owner1Token = await loginAs('o1.p7@example.com', pw);
    owner2Token = await loginAs('o2.p7@example.com', pw);
    tenantToken = await loginAs('t1.p7@example.com', pw);
    vendorToken = await loginAs('vendor.p7@example.com', pw);
    applicantToken = await loginAs('app.p7@example.com', pw);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('enforces role/field matrix, cross-owner isolation, tightened Phase 6 RBAC, CSV BOM/formula safety, PDFs, trends, and /reports/health', async () => {
    // APPLICANT blocked everywhere
    await request(app.getHttpServer())
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${applicantToken}`)
      .expect(403);

    // PROPERTY_MANAGER gets ops dashboard without finance, and is blocked from financial reports
    const mgrSummary = await request(app.getHttpServer())
      .get('/api/v1/dashboard/summary?asOf=2026-12-28')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect((mgrSummary.body as { data: { finance?: unknown } }).data.finance).toBeUndefined();

    await request(app.getHttpServer())
      .get('/api/v1/reports/trial-balance')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/reports/income-statement')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    // ADMIN & ACCOUNTANT see finance card + /reports/health is healthy
    const adminSummary = await request(app.getHttpServer())
      .get('/api/v1/dashboard/summary?asOf=2026-12-28')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((adminSummary.body as { data: { finance?: unknown } }).data.finance).toBeDefined();

    const healthRes = await request(app.getHttpServer())
      .get('/api/v1/reports/health?asOf=2026-12-28')
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);
    expect((healthRes.body as { healthy: boolean }).healthy).toBe(true);

    // Cross-owner propertyId filter rejected with 403
    await request(app.getHttpServer())
      .get(`/api/v1/dashboard/summary?propertyId=${prop2Id}`)
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/reports/owner-summary?ownerId=${owner1Id}`)
      .set('Authorization', `Bearer ${owner2Token}`)
      .expect(403);

    // Owner blocked from tenant-payment-behavior; tenant & vendor get own summary
    await request(app.getHttpServer())
      .get('/api/v1/reports/tenant-payment-behavior')
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${tenantToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${vendorToken}`)
      .expect(200);

    // Trends zero-fill
    const trendsRes = await request(app.getHttpServer())
      .get('/api/v1/dashboard/trends?metric=revenue&from=2026-10&to=2026-12&interval=month')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const pts = (trendsRes.body as { data: { points: Array<{ period: string; value: number }> } })
      .data.points;
    expect(pts).toHaveLength(3);
    expect(pts[0]).toEqual({ period: '2026-10', value: 0 });
    expect(pts[2]).toEqual({ period: '2026-12', value: 200000 });

    // CSV streaming: UTF-8 BOM + formula-injection neutralized (`=EVIL() Tenant` -> `'=EVIL() Tenant`)
    const csvRes = await request(app.getHttpServer())
      .get('/api/v1/reports/rent-roll?format=csv')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text.startsWith(UTF8_BOM)).toBe(true);
    expect(csvRes.text).toContain("'=EVIL() Tenant");

    // PDF exports return application/pdf
    const rrPdf = await request(app.getHttpServer())
      .get('/api/v1/reports/rent-roll?format=pdf')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(rrPdf.headers['content-type']).toContain('application/pdf');

    const osPdf = await request(app.getHttpServer())
      .get(`/api/v1/reports/owner-summary?ownerId=${owner1Id}&format=pdf`)
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(200);
    expect(osPdf.headers['content-type']).toContain('application/pdf');

    // Audit logged for REPORT_EXPORTED
    const exportLogs = await prisma.auditLog.count({ where: { action: 'REPORT_EXPORTED' } });
    expect(exportLogs).toBeGreaterThanOrEqual(3);

    // Settings update audited & attention list responds
    await request(app.getHttpServer())
      .patch('/api/v1/dashboard/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ overdueDaysThreshold: 5, vacancyDaysThreshold: 14 })
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/dashboard/attention')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/dashboard/properties')
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/dashboard/activity')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // Verify prop1Id scoped lookup works for owner1
    await request(app.getHttpServer())
      .get(`/api/v1/dashboard/summary?propertyId=${prop1Id}`)
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(200);
  });
});

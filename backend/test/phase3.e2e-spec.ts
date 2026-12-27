import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  DepositStatus,
  LeaseReminderType,
  LeaseStatus,
  ManagementFeeType,
  PropertyType,
  Role,
  ScreeningStatus,
  UnitStatus,
  UserStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import request from 'supertest';
import { App } from 'supertest/types';
import * as zlib from 'zlib';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/common/setup/app-setup';
import { addDays, formatCalendarDate, getTodayCalendarDate } from '../src/common/utils/date.util';
import { LeaseLifecycleService } from '../src/leases/lease-lifecycle.service';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';

interface LoginBody {
  accessToken: string;
}

interface LeaseBody {
  id: string;
  unitId: string;
  tenantId: string;
  startDate: string;
  endDate: string;
  rentAmount: number;
  depositAmount: number;
  status: LeaseStatus;
  renewedFromLeaseId: string | null;
  deposit: {
    id: string;
    leaseId: string;
    carriedFromLeaseId: string | null;
    amount: number;
    status: DepositStatus;
    deductedAmount: number;
    refundedAmount: number;
  } | null;
}

function decodePdfTjStrings(content: string): string {
  const lines: string[] = [];
  const tjArrayRegex = /\[([\s\S]*?)\]\s*TJ/g;
  let match: RegExpExecArray | null;
  while ((match = tjArrayRegex.exec(content)) !== null) {
    const hexRegex = /<([0-9a-fA-F]+)>/g;
    let hexMatch: RegExpExecArray | null;
    let decoded = '';
    while ((hexMatch = hexRegex.exec(match[1])) !== null) {
      decoded += Buffer.from(hexMatch[1], 'hex').toString('latin1');
    }
    if (decoded) lines.push(decoded);
  }
  return lines.join('\n');
}

function extractPdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const pieces: string[] = [raw, decodePdfTjStrings(raw)];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    try {
      const inflated = zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1');
      pieces.push(inflated, decodePdfTjStrings(inflated));
    } catch {
      // Uncompressed stream; ignore inflate error.
    }
  }
  return pieces.join('\n');
}

describe('Phase 3 Lease Management (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let lifecycleService: LeaseLifecycleService;

  const mailServiceMock = {
    sendInvitationEmail: jest.fn().mockResolvedValue(true),
    sendPasswordResetEmail: jest.fn().mockResolvedValue(true),
    sendLeaseActivatedEmail: jest.fn().mockResolvedValue(true),
    sendLeaseReminderEmail: jest.fn().mockResolvedValue(true),
    sendLeaseTerminatedEmail: jest.fn().mockResolvedValue(true),
    sendInvoiceIssuedEmail: jest.fn().mockResolvedValue(true),
    sendOverdueNoticeEmail: jest.fn().mockResolvedValue(true),
    sendPaymentReceiptEmail: jest.fn().mockResolvedValue(true),
  };

  let adminToken: string;
  let managerToken: string;
  let accountantToken: string;
  let owner1Token: string;
  let owner2Token: string;
  let tenant1Token: string;
  let tenant2Token: string;
  let vendorToken: string;

  let tenant1Id: string;
  let tenant2Id: string;
  let prop1Unit1Id: string;
  let prop1UnitMaintId: string;
  let prop1Unit2Id: string;
  let prop2Unit1Id: string;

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
    process.env.COMPANY_NAME = 'E2E Property Management';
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
    lifecycleService = app.get(LeaseLifecycleService);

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

    const pw = 'StrongPhase3Pass123!';
    const pwHash = await argon2.hash(pw, { type: argon2.argon2id });

    await prisma.user.create({
      data: {
        email: 'admin.p3@example.com',
        passwordHash: pwHash,
        role: Role.ADMIN,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Admin P3' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'mgr.p3@example.com',
        passwordHash: pwHash,
        role: Role.PROPERTY_MANAGER,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Manager P3' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'acct.p3@example.com',
        passwordHash: pwHash,
        role: Role.ACCOUNTANT,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Accountant P3' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'vendor.p3@example.com',
        passwordHash: pwHash,
        role: Role.VENDOR,
        status: UserStatus.ACTIVE,
        vendorProfile: { create: { name: 'FixIt Plumbing' } },
      },
    });

    const owner1 = await prisma.user.create({
      data: {
        email: 'owner1.p3@example.com',
        passwordHash: pwHash,
        role: Role.OWNER,
        status: UserStatus.ACTIVE,
        ownerProfile: { create: { name: 'Owner One LLC' } },
      },
      include: { ownerProfile: true },
    });
    const owner2 = await prisma.user.create({
      data: {
        email: 'owner2.p3@example.com',
        passwordHash: pwHash,
        role: Role.OWNER,
        status: UserStatus.ACTIVE,
        ownerProfile: { create: { name: 'Owner Two LLC' } },
      },
      include: { ownerProfile: true },
    });

    const tenant1 = await prisma.user.create({
      data: {
        email: 'tenant1.p3@example.com',
        passwordHash: pwHash,
        role: Role.TENANT,
        status: UserStatus.ACTIVE,
        tenantProfile: {
          create: { name: 'Maya Patel', screeningStatus: ScreeningStatus.APPROVED },
        },
      },
      include: { tenantProfile: true },
    });
    tenant1Id = tenant1.tenantProfile!.id;

    const tenant2 = await prisma.user.create({
      data: {
        email: 'tenant2.p3@example.com',
        passwordHash: pwHash,
        role: Role.TENANT,
        status: UserStatus.ACTIVE,
        tenantProfile: {
          create: { name: 'Liam Carter', screeningStatus: ScreeningStatus.APPROVED },
        },
      },
      include: { tenantProfile: true },
    });
    tenant2Id = tenant2.tenantProfile!.id;

    const prop1 = await prisma.property.create({
      data: {
        ownerId: owner1.ownerProfile!.id,
        name: 'Oakwood P3',
        addressLine: '10 Oakwood Way',
        city: 'Austin',
        region: 'TX',
        country: 'US',
        type: PropertyType.APARTMENT_BUILDING,
        managementFeeType: ManagementFeeType.PERCENTAGE,
        managementFeeValue: 800,
      },
    });
    const prop2 = await prisma.property.create({
      data: {
        ownerId: owner2.ownerProfile!.id,
        name: 'Summit P3',
        addressLine: '20 Summit Ave',
        city: 'Denver',
        region: 'CO',
        country: 'US',
        type: PropertyType.HOUSE,
        managementFeeType: ManagementFeeType.FIXED,
        managementFeeValue: 20000,
      },
    });

    const u1 = await prisma.unit.create({
      data: {
        propertyId: prop1.id,
        unitNumber: 'A-101',
        floor: 1,
        bedrooms: 2,
        bathrooms: '1.5',
        baseRent: 180000,
        status: UnitStatus.VACANT,
      },
    });
    prop1Unit1Id = u1.id;

    const uMaint = await prisma.unit.create({
      data: {
        propertyId: prop1.id,
        unitNumber: 'A-102',
        floor: 1,
        bedrooms: 1,
        bathrooms: '1.0',
        baseRent: 140000,
        status: UnitStatus.UNDER_MAINTENANCE,
      },
    });
    prop1UnitMaintId = uMaint.id;

    const u2 = await prisma.unit.create({
      data: {
        propertyId: prop1.id,
        unitNumber: 'A-201',
        floor: 2,
        bedrooms: 1,
        bathrooms: '1.0',
        baseRent: 150000,
        status: UnitStatus.VACANT,
      },
    });
    prop1Unit2Id = u2.id;

    const p2u1 = await prisma.unit.create({
      data: {
        propertyId: prop2.id,
        unitNumber: 'S-1',
        floor: 1,
        bedrooms: 3,
        bathrooms: '2.0',
        baseRent: 240000,
        status: UnitStatus.VACANT,
      },
    });
    prop2Unit1Id = p2u1.id;

    adminToken = await loginAs('admin.p3@example.com', pw);
    managerToken = await loginAs('mgr.p3@example.com', pw);
    accountantToken = await loginAs('acct.p3@example.com', pw);
    owner1Token = await loginAs('owner1.p3@example.com', pw);
    owner2Token = await loginAs('owner2.p3@example.com', pw);
    tenant1Token = await loginAs('tenant1.p3@example.com', pw);
    tenant2Token = await loginAs('tenant2.p3@example.com', pw);
    vendorToken = await loginAs('vendor.p3@example.com', pw);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('prevents overlapping activations under concurrency, allows adjacent renewals, keeps unit OCCUPIED, and verifies PDF/RBAC', async () => {
    // UNDER_MAINTENANCE unit cannot create or activate a lease
    await request(app.getHttpServer())
      .post('/api/v1/leases')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        unitId: prop1UnitMaintId,
        tenantId: tenant1Id,
        startDate: todayStr,
        endDate: plusDays(180),
        rentAmount: 140000,
        depositAmount: 140000,
        billingDay: 1,
      })
      .expect(400);

    // Two overlapping DRAFT leases on prop1Unit1Id (DRAFTs do not block each other)
    const draftARes = await request(app.getHttpServer())
      .post('/api/v1/leases')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        unitId: prop1Unit1Id,
        tenantId: tenant1Id,
        startDate: todayStr,
        endDate: plusDays(45),
        rentAmount: 180000,
        depositAmount: 180000,
        billingDay: 1,
        terms: 'No smoking inside the unit.',
      })
      .expect(201);
    const draftAId = (draftARes.body as LeaseBody).id;

    const draftBRes = await request(app.getHttpServer())
      .post('/api/v1/leases')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        unitId: prop1Unit1Id,
        tenantId: tenant2Id,
        startDate: todayStr,
        endDate: plusDays(60),
        rentAmount: 185000,
        depositAmount: 185000,
        billingDay: 1,
      })
      .expect(201);
    const draftBId = (draftBRes.body as LeaseBody).id;

    // Concurrent activation race: exactly ONE succeeds (200), ONE fails (409)
    const [resA, resB] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/leases/${draftAId}/activate`)
        .set('Authorization', `Bearer ${managerToken}`),
      request(app.getHttpServer())
        .post(`/api/v1/leases/${draftBId}/activate`)
        .set('Authorization', `Bearer ${managerToken}`),
    ]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([200, 409]);

    const activeLeaseId = resA.status === 200 ? draftAId : draftBId;
    const losingDraftId = resA.status === 200 ? draftBId : draftAId;
    const winningTenantToken = resA.status === 200 ? tenant1Token : tenant2Token;
    const otherTenantToken = resA.status === 200 ? tenant2Token : tenant1Token;
    const winningTenantId = resA.status === 200 ? tenant1Id : tenant2Id;
    const winningTenantName = resA.status === 200 ? 'Maya Patel' : 'Liam Carter';

    // Delete losing DRAFT lease
    await request(app.getHttpServer())
      .delete(`/api/v1/leases/${losingDraftId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    // Unit is now OCCUPIED and exposes currentLease
    const unitRes = await request(app.getHttpServer())
      .get(`/api/v1/units/${prop1Unit1Id}`)
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(200);
    expect((unitRes.body as { status: UnitStatus; currentLease: { id: string } }).status).toBe(
      UnitStatus.OCCUPIED,
    );
    expect((unitRes.body as { currentLease: { id: string } }).currentLease.id).toBe(activeLeaseId);

    // Cannot edit rent/dates/tenant on ACTIVE lease
    await request(app.getHttpServer())
      .patch(`/api/v1/leases/${activeLeaseId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ rentAmount: 999999 })
      .expect(400);

    // RBAC & ownership checks
    await request(app.getHttpServer())
      .get(`/api/v1/leases/${activeLeaseId}`)
      .set('Authorization', `Bearer ${otherTenantToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/leases/${activeLeaseId}`)
      .set('Authorization', `Bearer ${owner2Token}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/leases/${activeLeaseId}`)
      .set('Authorization', `Bearer ${vendorToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/leases/${activeLeaseId}`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);

    // Tenant lease history & /me/leases integration
    const tenantProfile = await request(app.getHttpServer())
      .get(`/api/v1/tenants/${winningTenantId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect((tenantProfile.body as { leaseHistory: Array<{ id: string }> }).leaseHistory[0].id).toBe(
      activeLeaseId,
    );

    const myLeases = await request(app.getHttpServer())
      .get('/api/v1/tenants/me/leases')
      .set('Authorization', `Bearer ${winningTenantToken}`)
      .expect(200);
    expect((myLeases.body as Array<{ id: string }>)[0].id).toBe(activeLeaseId);

    const ownerLeases = await request(app.getHttpServer())
      .get('/api/v1/owners/me/leases')
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(200);
    expect((ownerLeases.body as Array<{ id: string }>).length).toBeGreaterThanOrEqual(1);

    // PDF download succeeds for owning tenant & owner, 403 for other tenant/owner
    const pdfRes = await request(app.getHttpServer())
      .get(`/api/v1/leases/${activeLeaseId}/pdf`)
      .set('Authorization', `Bearer ${winningTenantToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    const pdfBuf = pdfRes.body as Buffer;
    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const pdfText = extractPdfText(pdfBuf);
    expect(pdfText).toContain(winningTenantName);
    expect(pdfText).toContain('A-101');

    await request(app.getHttpServer())
      .get(`/api/v1/leases/${activeLeaseId}/pdf`)
      .set('Authorization', `Bearer ${otherTenantToken}`)
      .expect(403);

    // Daily job marks lease EXPIRING (ends in <= 60 days) and sends reminder ONCE
    const firstJob = await lifecycleService.runDaily(todayStr);
    expect(firstJob.movedToExpiring).toBe(1);
    expect(firstJob.remindersSent).toBe(1);

    const secondJob = await lifecycleService.runDaily(todayStr);
    expect(secondJob.movedToExpiring).toBe(0);
    expect(secondJob.remindersSent).toBe(0);

    const reminders = await prisma.leaseReminder.findMany({ where: { leaseId: activeLeaseId } });
    expect(reminders).toHaveLength(1);
    expect([LeaseReminderType.EXPIRY_60, LeaseReminderType.EXPIRY_30]).toContain(reminders[0].type);

    // Renew the EXPIRING lease; second renewal returns 409
    const renewRes = await request(app.getHttpServer())
      .post(`/api/v1/leases/${activeLeaseId}/renew`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ newEndDate: plusDays(400), newRentAmount: 190000 })
      .expect(201);
    const renewalId = (renewRes.body as LeaseBody).id;
    expect((renewRes.body as LeaseBody).renewedFromLeaseId).toBe(activeLeaseId);

    await request(app.getHttpServer())
      .post(`/api/v1/leases/${activeLeaseId}/renew`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ newEndDate: plusDays(400) })
      .expect(409);

    // Bring old lease near end so renewal can activate adjacent to it, verify deposit carried over
    await prisma.lease.update({
      where: { id: activeLeaseId },
      data: { endDate: addDays(today, 2) },
    });
    await prisma.lease.update({
      where: { id: renewalId },
      data: { startDate: addDays(today, 3) },
    });

    const activatedRenewal = await request(app.getHttpServer())
      .post(`/api/v1/leases/${renewalId}/activate`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const renewalBody = activatedRenewal.body as LeaseBody;
    expect(renewalBody.status).toBe(LeaseStatus.ACTIVE);
    expect(renewalBody.deposit?.carriedFromLeaseId).toBe(activeLeaseId);

    // Expire old lease via daily job on day +4 -> unit must STAY OCCUPIED because renewal is ACTIVE
    const expiryJob = await lifecycleService.runDaily(plusDays(4));
    expect(expiryJob.movedToExpired).toBe(1);

    const unitAfterOldExpiry = await prisma.unit.findUnique({ where: { id: prop1Unit1Id } });
    expect(unitAfterOldExpiry?.status).toBe(UnitStatus.OCCUPIED);

    // Manual job trigger works for ADMIN
    await request(app.getHttpServer())
      .post('/api/v1/leases/jobs/run')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ date: plusDays(4) })
      .expect(200);

    // Terminate a lease with partial deposit deduction, cancelling a pending renewal
    const termDraft = await request(app.getHttpServer())
      .post('/api/v1/leases')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        unitId: prop1Unit2Id,
        tenantId: tenant1Id,
        startDate: todayStr,
        endDate: plusDays(120),
        rentAmount: 150000,
        depositAmount: 150000,
        billingDay: 1,
      })
      .expect(201);
    const termLeaseId = (termDraft.body as LeaseBody).id;

    await request(app.getHttpServer())
      .post(`/api/v1/leases/${termLeaseId}/activate`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    // Phase 4: non-renewal activation creates a PENDING deposit + DEPOSIT invoice.
    // Pay the deposit invoice so the deposit becomes HELD before testing deductions.
    const depositInvoice = await prisma.invoice.findFirstOrThrow({
      where: { leaseId: termLeaseId, type: 'DEPOSIT' },
    });
    await request(app.getHttpServer())
      .post(`/api/v1/invoices/${depositInvoice.id}/payments`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        amount: 150000,
        method: 'BANK_TRANSFER',
        paidAt: todayStr,
      })
      .expect(201);

    const pendingRenewal = await request(app.getHttpServer())
      .post(`/api/v1/leases/${termLeaseId}/renew`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ newEndDate: plusDays(480) })
      .expect(201);
    const pendingRenewalId = (pendingRenewal.body as LeaseBody).id;

    // Deduction > deposit rejected
    await request(app.getHttpServer())
      .post(`/api/v1/leases/${termLeaseId}/terminate`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        terminationDate: todayStr,
        reason: 'Too much',
        depositDeductions: [{ reason: 'Excess', amount: 200000 }],
      })
      .expect(400);

    const termRes = await request(app.getHttpServer())
      .post(`/api/v1/leases/${termLeaseId}/terminate`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        terminationDate: todayStr,
        reason: 'Relocation',
        depositDeductions: [{ reason: 'Cleaning', amount: 30000 }],
      })
      .expect(200);
    const termBody = termRes.body as LeaseBody;
    expect(termBody.status).toBe(LeaseStatus.TERMINATED);
    expect(termBody.deposit?.status).toBe(DepositStatus.PARTIALLY_REFUNDED);
    expect(termBody.deposit?.refundedAmount).toBe(120000);

    const cancelledRenewal = await prisma.lease.findUnique({ where: { id: pendingRenewalId } });
    expect(cancelledRenewal).toBeNull();

    const vacatedUnit = await prisma.unit.findUnique({ where: { id: prop1Unit2Id } });
    expect(vacatedUnit?.status).toBe(UnitStatus.VACANT);

    // Confirm prop2Unit1Id remains unused & VACANT
    const prop2Unit = await prisma.unit.findUnique({ where: { id: prop2Unit1Id } });
    expect(prop2Unit?.status).toBe(UnitStatus.VACANT);
  });
});

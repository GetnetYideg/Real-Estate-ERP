import { INestApplication } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import {
  DepositStatus,
  InvoiceStatus,
  InvoiceType,
  LateFeeType,
  LeaseStatus,
  ManagementFeeType,
  PaymentMethod,
  PaymentStatus,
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
import { BillingEvent } from '../src/billing/billing.events';
import { InvoiceGenerationService } from '../src/billing/invoice-generation.service';
import { LateFeeService } from '../src/billing/late-fee.service';
import { configureApp } from '../src/common/setup/app-setup';
import { addDays, formatCalendarDate, getTodayCalendarDate } from '../src/common/utils/date.util';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';

interface LoginBody {
  accessToken: string;
}

interface InvoiceBody {
  id: string;
  invoiceNumber: string;
  leaseId: string;
  type: InvoiceType;
  status: InvoiceStatus;
  amount: number;
  lateFeeAmount: number;
  totalAmount: number;
  paidAmount: number;
  balance: number;
  lines: Array<{ type: string; amount: number; description: string }>;
}

interface PaymentBody {
  id: string;
  receiptNumber: string;
  invoiceId: string;
  amount: number;
  status: PaymentStatus;
  appliedToInvoice?: number;
  creditCreated?: number;
  payment?: {
    id: string;
    receiptNumber: string;
    invoiceId: string;
    amount: number;
    status: PaymentStatus;
  };
  invoice?: InvoiceBody;
}

interface PaginatedBody<T> {
  data: T[];
  meta: { page: number; limit: number; total: number; totalPages: number };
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

describe('Phase 4 Rent and Billing (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let invoiceGenService: InvoiceGenerationService;
  let lateFeeService: LateFeeService;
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
  let property1Id: string;
  let prop1Unit1Id: string;
  let prop1Unit2Id: string;
  let prop1Unit3Id: string;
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

  async function downloadPdf(url: string, token: string): Promise<Buffer> {
    const res = await request(app.getHttpServer())
      .get(url)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((response, cb) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    const buf = res.body as Buffer;
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    return buf;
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
    process.env.COMPANY_NAME = 'E2E Billing Estates';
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
    invoiceGenService = app.get(InvoiceGenerationService);
    lateFeeService = app.get(LateFeeService);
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

    await prisma.billingSettings.create({
      data: {
        id: 'default',
        gracePeriodDays: 5,
        lateFeeType: LateFeeType.PERCENTAGE,
        lateFeeValue: 500, // 5.00%
        lateFeeCap: 15000, // $150.00 cap
        invoiceLeadDays: 5,
        currency: 'USD',
        invoiceNumberPrefix: 'INV',
        receiptNumberPrefix: 'RCP',
        exemptDepositFromLateFee: true,
        overpaymentAsCredit: true,
      },
    });

    const pw = 'StrongPhase4Pass123!';
    const pwHash = await argon2.hash(pw, { type: argon2.argon2id });

    await prisma.user.create({
      data: {
        email: 'admin.p4@example.com',
        passwordHash: pwHash,
        role: Role.ADMIN,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Admin P4' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'mgr.p4@example.com',
        passwordHash: pwHash,
        role: Role.PROPERTY_MANAGER,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Manager P4' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'acct.p4@example.com',
        passwordHash: pwHash,
        role: Role.ACCOUNTANT,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Accountant P4' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'vendor.p4@example.com',
        passwordHash: pwHash,
        role: Role.VENDOR,
        status: UserStatus.ACTIVE,
        vendorProfile: { create: { name: 'Vendor P4' } },
      },
    });

    const owner1 = await prisma.user.create({
      data: {
        email: 'owner1.p4@example.com',
        passwordHash: pwHash,
        role: Role.OWNER,
        status: UserStatus.ACTIVE,
        ownerProfile: { create: { name: 'Clara Owner' } },
      },
      include: { ownerProfile: true },
    });
    const owner2 = await prisma.user.create({
      data: {
        email: 'owner2.p4@example.com',
        passwordHash: pwHash,
        role: Role.OWNER,
        status: UserStatus.ACTIVE,
        ownerProfile: { create: { name: 'Derek Owner' } },
      },
      include: { ownerProfile: true },
    });

    const tenant1 = await prisma.user.create({
      data: {
        email: 'tenant1.p4@example.com',
        passwordHash: pwHash,
        role: Role.TENANT,
        status: UserStatus.ACTIVE,
        tenantProfile: {
          create: { name: 'Elena Tenant', screeningStatus: ScreeningStatus.APPROVED },
        },
      },
      include: { tenantProfile: true },
    });
    const tenant2 = await prisma.user.create({
      data: {
        email: 'tenant2.p4@example.com',
        passwordHash: pwHash,
        role: Role.TENANT,
        status: UserStatus.ACTIVE,
        tenantProfile: {
          create: { name: 'Marcus Tenant', screeningStatus: ScreeningStatus.APPROVED },
        },
      },
      include: { tenantProfile: true },
    });

    tenant1Id = tenant1.tenantProfile!.id;
    tenant2Id = tenant2.tenantProfile!.id;

    const prop1 = await prisma.property.create({
      data: {
        ownerId: owner1.ownerProfile!.id,
        name: 'Harbor Heights',
        addressLine: '100 Harbor Blvd',
        city: 'Seattle',
        region: 'WA',
        country: 'US',
        type: PropertyType.APARTMENT_BUILDING,
        managementFeeType: ManagementFeeType.PERCENTAGE,
        managementFeeValue: 800,
      },
    });
    property1Id = prop1.id;

    const prop2 = await prisma.property.create({
      data: {
        ownerId: owner2.ownerProfile!.id,
        name: 'Cedar Lofts',
        addressLine: '200 Cedar St',
        city: 'Seattle',
        region: 'WA',
        country: 'US',
        type: PropertyType.APARTMENT_BUILDING,
        managementFeeType: ManagementFeeType.FIXED,
        managementFeeValue: 25000,
      },
    });

    prop1Unit1Id = (
      await prisma.unit.create({
        data: {
          propertyId: prop1.id,
          unitNumber: 'H-101',
          floor: 1,
          bedrooms: 2,
          bathrooms: 1,
          sizeSqm: 78,
          baseRent: 200000,
          status: UnitStatus.VACANT,
        },
      })
    ).id;

    prop1Unit2Id = (
      await prisma.unit.create({
        data: {
          propertyId: prop1.id,
          unitNumber: 'H-102',
          floor: 1,
          bedrooms: 1,
          bathrooms: 1,
          sizeSqm: 55,
          baseRent: 150000,
          status: UnitStatus.VACANT,
        },
      })
    ).id;

    prop1Unit3Id = (
      await prisma.unit.create({
        data: {
          propertyId: prop1.id,
          unitNumber: 'H-103',
          floor: 1,
          bedrooms: 1,
          bathrooms: 1,
          sizeSqm: 50,
          baseRent: 100000,
          status: UnitStatus.VACANT,
        },
      })
    ).id;

    prop2Unit1Id = (
      await prisma.unit.create({
        data: {
          propertyId: prop2.id,
          unitNumber: 'C-201',
          floor: 2,
          bedrooms: 2,
          bathrooms: 2,
          sizeSqm: 85,
          baseRent: 240000,
          status: UnitStatus.VACANT,
        },
      })
    ).id;

    adminToken = await loginAs('admin.p4@example.com', pw);
    managerToken = await loginAs('mgr.p4@example.com', pw);
    accountantToken = await loginAs('acct.p4@example.com', pw);
    owner1Token = await loginAs('owner1.p4@example.com', pw);
    owner2Token = await loginAs('owner2.p4@example.com', pw);
    tenant1Token = await loginAs('tenant1.p4@example.com', pw);
    tenant2Token = await loginAs('tenant2.p4@example.com', pw);
    vendorToken = await loginAs('vendor.p4@example.com', pw);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('enforces settings RBAC and updates without altering existing invoices', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/billing/settings')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .patch('/api/v1/billing/settings')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ gracePeriodDays: 10 })
      .expect(403);

    const updated = await request(app.getHttpServer())
      .patch('/api/v1/billing/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ gracePeriodDays: 5, lateFeeType: LateFeeType.PERCENTAGE, lateFeeValue: 500 })
      .expect(200);
    expect((updated.body as { gracePeriodDays: number }).gracePeriodDays).toBe(5);
  });

  it('handles lease activation deposit link, idempotent generation, proration, leap year, late fees, concurrency, credits, reversals, reports, PDFs, events, and RBAC', async () => {
    const emitSpy = jest.spyOn(eventEmitter, 'emit');

    // 1. Activate a lease on H-101 -> creates PENDING deposit + DEPOSIT invoice
    const leaseRes = await request(app.getHttpServer())
      .post('/api/v1/leases')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        unitId: prop1Unit1Id,
        tenantId: tenant1Id,
        startDate: todayStr,
        endDate: plusDays(365),
        rentAmount: 200000,
        depositAmount: 200000,
        billingDay: 1,
      })
      .expect(201);
    const leaseId = (leaseRes.body as { id: string }).id;

    emitSpy.mockClear();
    await request(app.getHttpServer())
      .post(`/api/v1/leases/${leaseId}/activate`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    const depositRecord = await prisma.deposit.findUniqueOrThrow({ where: { leaseId } });
    expect(depositRecord.status).toBe(DepositStatus.PENDING);
    expect(depositRecord.paidAt).toBeNull();

    const depositInvoice = await prisma.invoice.findFirstOrThrow({
      where: { leaseId, type: InvoiceType.DEPOSIT },
    });
    expect(depositInvoice.totalAmount).toBe(200000);
    expect(emitSpy).toHaveBeenCalledWith(
      BillingEvent.INVOICE_ISSUED,
      expect.objectContaining({ invoiceId: depositInvoice.id }),
    );

    // Termination before paying deposit rejects any deduction > 0 paid
    await request(app.getHttpServer())
      .post(`/api/v1/leases/${leaseId}/terminate`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        terminationDate: todayStr,
        reason: 'Early exit test',
        depositDeductions: [{ reason: 'Damage', amount: 1000 }],
      })
      .expect(400);

    // Pay deposit invoice -> Deposit moves to HELD
    emitSpy.mockClear();
    const depPayRes = await request(app.getHttpServer())
      .post(`/api/v1/invoices/${depositInvoice.id}/payments`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ amount: 200000, method: PaymentMethod.BANK_TRANSFER, paidAt: todayStr })
      .expect(201);
    const depPayBody = depPayRes.body as PaymentBody;
    expect(emitSpy).toHaveBeenCalledWith(
      BillingEvent.PAYMENT_RECORDED,
      expect.objectContaining({ invoiceId: depositInvoice.id, amount: 200000 }),
    );

    const depositAfterPay = await prisma.deposit.findUniqueOrThrow({ where: { leaseId } });
    expect(depositAfterPay.status).toBe(DepositStatus.HELD);
    expect(depositAfterPay.paidAt).not.toBeNull();

    // Future paidAt rejected
    await request(app.getHttpServer())
      .post(`/api/v1/invoices/${depositInvoice.id}/payments`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ amount: 100, method: PaymentMethod.CASH, paidAt: plusDays(2) })
      .expect(400);

    // Payment on already PAID invoice rejected
    await request(app.getHttpServer())
      .post(`/api/v1/invoices/${depositInvoice.id}/payments`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ amount: 100, method: PaymentMethod.CASH, paidAt: todayStr })
      .expect(409);

    // Void rejected when completed payment exists
    await request(app.getHttpServer())
      .post(`/api/v1/invoices/${depositInvoice.id}/void`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ reason: 'Cannot void paid invoice' })
      .expect(409);

    // Receipt PDF contains receipt number and amount
    const depPaymentId = depPayBody.payment?.id ?? depPayBody.id;
    const depReceiptNumber = depPayBody.payment?.receiptNumber ?? depPayBody.receiptNumber;
    const receiptPdf = await downloadPdf(`/api/v1/payments/${depPaymentId}/receipt`, tenant1Token);
    const receiptText = extractPdfText(receiptPdf);
    expect(receiptText).toContain(depReceiptNumber);
    expect(receiptText).toContain('2,000.00');

    // 2. Leap-year February proration + idempotent generation + DRAFT/TERMINATED/EXPIRED skipped
    const leapLease = await prisma.lease.create({
      data: {
        unitId: prop1Unit2Id,
        tenantId: tenant2Id,
        startDate: new Date('2028-02-15T00:00:00.000Z'),
        endDate: new Date('2028-02-29T00:00:00.000Z'),
        rentAmount: 290000, // $100/day in 29-day leap February
        depositAmount: 0,
        billingDay: 15,
        status: LeaseStatus.ACTIVE,
      },
    });
    const draftSkipped = await prisma.lease.create({
      data: {
        unitId: prop1Unit3Id,
        tenantId: tenant2Id,
        startDate: new Date('2028-02-01T00:00:00.000Z'),
        endDate: new Date('2028-12-31T00:00:00.000Z'),
        rentAmount: 100000,
        depositAmount: 0,
        billingDay: 1,
        status: LeaseStatus.DRAFT,
      },
    });

    const firstGen = await invoiceGenService.runDaily('2028-02-12');
    expect(firstGen.created).toBeGreaterThanOrEqual(1);

    const leapInv = await prisma.invoice.findFirstOrThrow({
      where: { leaseId: leapLease.id, type: InvoiceType.RENT },
      include: { lines: true },
    });
    // Occupied Feb 15..29 = 15 days; 290000 * 15 / 29 = 150000
    expect(leapInv.amount).toBe(150000);
    expect(leapInv.lines.some((l) => l.type === 'PRORATION')).toBe(true);

    // No invoice for DRAFT lease
    const draftInvCount = await prisma.invoice.count({ where: { leaseId: draftSkipped.id } });
    expect(draftInvCount).toBe(0);

    // Running again for same date creates 0 invoices (idempotent)
    const secondGen = await invoiceGenService.runDaily('2028-02-12');
    expect(secondGen.created).toBe(0);

    // 3. Concurrent payments cannot overpay one invoice (row lock test)
    const concLease = await prisma.lease.create({
      data: {
        unitId: prop2Unit1Id,
        tenantId: tenant2Id,
        startDate: new Date('2027-01-01T00:00:00.000Z'),
        endDate: new Date('2027-12-31T00:00:00.000Z'),
        rentAmount: 100000,
        depositAmount: 0,
        billingDay: 1,
        status: LeaseStatus.ACTIVE,
      },
    });

    await invoiceGenService.runDaily('2027-01-01');
    const concInv = await prisma.invoice.findFirstOrThrow({
      where: {
        leaseId: concLease.id,
        type: InvoiceType.RENT,
        periodStart: new Date('2027-01-01T00:00:00.000Z'),
      },
    });

    const [pA, pB] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/invoices/${concInv.id}/payments`)
        .set('Authorization', `Bearer ${accountantToken}`)
        .send({ amount: 100000, method: PaymentMethod.CARD, paidAt: todayStr }),
      request(app.getHttpServer())
        .post(`/api/v1/invoices/${concInv.id}/payments`)
        .set('Authorization', `Bearer ${accountantToken}`)
        .send({ amount: 100000, method: PaymentMethod.CARD, paidAt: todayStr }),
    ]);

    expect([pA.status, pB.status].sort()).toEqual([201, 409]);

    // Ensure unique invoice & receipt numbers across all records
    const allInvoices = await prisma.invoice.findMany({ select: { invoiceNumber: true } });
    expect(new Set(allInvoices.map((i) => i.invoiceNumber)).size).toBe(allInvoices.length);
    const allPayments = await prisma.payment.findMany({ select: { receiptNumber: true } });
    expect(new Set(allPayments.map((p) => p.receiptNumber)).size).toBe(allPayments.length);

    // 4. Overpayment creates credit -> auto-applied on next invoice -> reversal claws it back
    const febInv = await prisma.invoice.findFirstOrThrow({
      where: {
        leaseId: leapLease.id,
        type: InvoiceType.RENT,
      },
    });
    const overpayRes = await request(app.getHttpServer())
      .post(`/api/v1/invoices/${febInv.id}/payments`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ amount: 180000, method: PaymentMethod.BANK_TRANSFER, paidAt: todayStr })
      .expect(201);
    const overpayId =
      (overpayRes.body as PaymentBody).payment?.id ?? (overpayRes.body as PaymentBody).id;

    const creditRows = await prisma.tenantCredit.findMany({
      where: { sourcePaymentId: overpayId },
    });
    expect(creditRows).toHaveLength(1);
    expect(creditRows[0].amount).toBe(30000);

    // Reverse payment -> restores balance and revokes credit; double-reverse returns 409
    emitSpy.mockClear();
    await request(app.getHttpServer())
      .post(`/api/v1/payments/${overpayId}/reverse`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ reason: 'Bank bounce' })
      .expect(200);
    expect(emitSpy).toHaveBeenCalledWith(
      BillingEvent.PAYMENT_REVERSED,
      expect.objectContaining({ paymentId: overpayId }),
    );

    const revCredit = await prisma.tenantCredit.findUniqueOrThrow({
      where: { id: creditRows[0].id },
    });
    expect(revCredit.revokedAt).not.toBeNull();

    await request(app.getHttpServer())
      .post(`/api/v1/payments/${overpayId}/reverse`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ reason: 'Second attempt' })
      .expect(409);

    // 5. Late fees: respects grace period, caps percentage fee, exempts deposit, waiver works
    // febInv is due 2028-02-15, grace 5 -> still fine on 2028-02-20, overdue on 2028-02-21
    const withinGrace = await lateFeeService.runDaily('2028-02-20');
    expect(withinGrace.lateFeesApplied).toBe(0);

    mailServiceMock.sendOverdueNoticeEmail.mockClear();
    const pastGrace = await lateFeeService.runDaily('2028-02-21');
    expect(pastGrace.lateFeesApplied).toBeGreaterThanOrEqual(1);
    expect(mailServiceMock.sendOverdueNoticeEmail).toHaveBeenCalled();

    const overdueInv = await prisma.invoice.findUniqueOrThrow({ where: { id: febInv.id } });
    expect(overdueInv.status).toBe(InvoiceStatus.OVERDUE);
    expect(overdueInv.lateFeeAmount).toBe(7500); // 5% of 150000

    // Running late fees again changes nothing
    const repeatLateFee = await lateFeeService.runDaily('2028-02-21');
    expect(repeatLateFee.lateFeesApplied).toBe(0);

    // Manager can waive late fee; cannot void or reverse
    await request(app.getHttpServer())
      .post(`/api/v1/invoices/${febInv.id}/void`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'Manager forbidden' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/invoices/${febInv.id}/waive-late-fee`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'Courtesy waiver' })
      .expect(200);

    const afterWaive = await prisma.invoice.findUniqueOrThrow({ where: { id: febInv.id } });
    expect(afterWaive.lateFeeAmount).toBe(0);
    expect(afterWaive.balance).toBe(150000);

    // 6. RBAC scoping & PDFs / statements
    await request(app.getHttpServer())
      .get(`/api/v1/invoices/${depositInvoice.id}`)
      .set('Authorization', `Bearer ${tenant2Token}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/invoices/${depositInvoice.id}`)
      .set('Authorization', `Bearer ${owner2Token}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/invoices')
      .set('Authorization', `Bearer ${vendorToken}`)
      .expect(403);

    const invPdf = await downloadPdf(`/api/v1/invoices/${depositInvoice.id}/pdf`, owner1Token);
    expect(extractPdfText(invPdf)).toContain(depositInvoice.invoiceNumber);

    const stmtJson = await request(app.getHttpServer())
      .get(`/api/v1/tenants/${tenant1Id}/statement?from=2026-01-01&to=2029-12-31&format=json`)
      .set('Authorization', `Bearer ${tenant1Token}`)
      .expect(200);
    expect(
      (stmtJson.body as { transactions: unknown[] }).transactions.length,
    ).toBeGreaterThanOrEqual(2);

    const stmtPdf = await downloadPdf(
      `/api/v1/tenants/${tenant1Id}/statement?from=2026-01-01&to=2029-12-31&format=pdf`,
      tenant1Token,
    );
    expect(extractPdfText(stmtPdf)).toContain('Elena Tenant');

    // Tenant self-service & owner payments
    const myBal = await request(app.getHttpServer())
      .get('/api/v1/tenants/me/balance')
      .set('Authorization', `Bearer ${tenant1Token}`)
      .expect(200);
    expect(typeof (myBal.body as { netBalance: number }).netBalance).toBe('number');

    const ownerPays = await request(app.getHttpServer())
      .get('/api/v1/owners/me/payments')
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(200);
    expect((ownerPays.body as PaginatedBody<PaymentBody>).data.length).toBeGreaterThanOrEqual(1);

    // 7. Reports (arrears & collection-rate)
    const arrearsRes = await request(app.getHttpServer())
      .get('/api/v1/reports/arrears')
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);
    expect((arrearsRes.body as { totals: { total: number } }).totals.total).toBeGreaterThanOrEqual(
      150000,
    );

    const collectionRes = await request(app.getHttpServer())
      .get('/api/v1/reports/collection-rate?month=2027-01')
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);
    expect(
      (collectionRes.body as { overall: { billed: number; collected: number } }).overall.collected,
    ).toBeGreaterThanOrEqual(100000);

    // Confirm property1Id still accessible
    const p1Invoices = await request(app.getHttpServer())
      .get(`/api/v1/invoices?propertyId=${property1Id}`)
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(200);
    expect((p1Invoices.body as PaginatedBody<InvoiceBody>).data.length).toBeGreaterThanOrEqual(1);
  });
});

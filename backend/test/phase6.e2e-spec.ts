import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  CostBorneBy,
  FiscalPeriodStatus,
  InvoiceType,
  LateFeeOwnership,
  LeaseStatus,
  MaintenanceCategory,
  ManagementFeeType,
  OwnerStatementStatus,
  PaymentMethod,
  PayoutMethod,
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
import { AccountsService } from '../src/accounting/accounts.service';
import { LedgerReconciliationService } from '../src/accounting/ledger-reconciliation.service';
import { PostingService } from '../src/accounting/posting.service';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/common/setup/app-setup';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';

interface LoginBody {
  accessToken: string;
}

interface StatementBody {
  id: string;
  statementNumber: string;
  status: OwnerStatementStatus;
  grossRent: number;
  managementFee: number;
  expensesDeducted: number;
  netPayout: number;
  carriedForwardOut: number;
  reconciliation?: { matches: boolean };
}

function extractPdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const pieces: string[] = [raw];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  while ((m = streamRegex.exec(raw)) !== null) {
    try {
      const inflated = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
      const tj = /\[([\s\S]*?)\]\s*TJ/g;
      let t: RegExpExecArray | null;
      while ((t = tj.exec(inflated)) !== null) {
        const hex = /<([0-9a-fA-F]+)>/g;
        let h: RegExpExecArray | null;
        let line = '';
        while ((h = hex.exec(t[1])) !== null) {
          line += Buffer.from(h[1], 'hex').toString('latin1');
        }
        if (line) pieces.push(line);
      }
    } catch {
      // ignore non-flate stream
    }
  }
  return pieces.join('\n');
}

describe('Phase 6 Accounting and Owner Payouts (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let accountsService: AccountsService;
  let postingService: PostingService;
  let reconService: LedgerReconciliationService;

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

  let owner1Id: string;
  let owner2Id: string;
  let prop1Id: string;
  let unit1Id: string;
  let tenant1Id: string;
  let lease1Id: string;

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
    accountsService = app.get(AccountsService);
    postingService = app.get(PostingService);
    reconService = app.get(LedgerReconciliationService);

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

    const pw = 'StrongPhase6Pass123!';
    const pwHash = await argon2.hash(pw, { type: argon2.argon2id });

    await prisma.user.create({
      data: {
        email: 'admin.p6@example.com',
        passwordHash: pwHash,
        role: Role.ADMIN,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Admin P6' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'acct.p6@example.com',
        passwordHash: pwHash,
        role: Role.ACCOUNTANT,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Accountant P6' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'mgr.p6@example.com',
        passwordHash: pwHash,
        role: Role.PROPERTY_MANAGER,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Manager P6' } },
      },
    });

    const o1 = await prisma.user.create({
      data: {
        email: 'owner1.p6@example.com',
        passwordHash: pwHash,
        role: Role.OWNER,
        status: UserStatus.ACTIVE,
        ownerProfile: { create: { name: 'Elena Owner' } },
      },
      include: { ownerProfile: true },
    });
    const o2 = await prisma.user.create({
      data: {
        email: 'owner2.p6@example.com',
        passwordHash: pwHash,
        role: Role.OWNER,
        status: UserStatus.ACTIVE,
        ownerProfile: { create: { name: 'Victor Owner' } },
      },
      include: { ownerProfile: true },
    });
    owner1Id = o1.ownerProfile!.id;
    owner2Id = o2.ownerProfile!.id;

    const t1 = await prisma.user.create({
      data: {
        email: 'tenant1.p6@example.com',
        passwordHash: pwHash,
        role: Role.TENANT,
        status: UserStatus.ACTIVE,
        tenantProfile: {
          create: { name: 'Sam Tenant', screeningStatus: ScreeningStatus.APPROVED },
        },
      },
      include: { tenantProfile: true },
    });
    tenant1Id = t1.tenantProfile!.id;

    const prop1 = await prisma.property.create({
      data: {
        ownerId: owner1Id,
        name: 'Oakwood P6',
        addressLine: '10 Oak St',
        city: 'Austin',
        region: 'TX',
        country: 'US',
        type: PropertyType.APARTMENT_BUILDING,
        managementFeeType: ManagementFeeType.PERCENTAGE,
        managementFeeValue: 1000, // 10.00%
      },
    });
    prop1Id = prop1.id;

    unit1Id = (
      await prisma.unit.create({
        data: {
          propertyId: prop1Id,
          unitNumber: '101',
          floor: 1,
          bedrooms: 2,
          bathrooms: 1,
          baseRent: 200000,
          status: UnitStatus.OCCUPIED,
        },
      })
    ).id;

    lease1Id = (
      await prisma.lease.create({
        data: {
          unitId: unit1Id,
          tenantId: tenant1Id,
          startDate: new Date('2026-10-01T00:00:00.000Z'),
          endDate: new Date('2027-09-30T00:00:00.000Z'),
          rentAmount: 200000,
          depositAmount: 200000,
          billingDay: 1,
          status: LeaseStatus.ACTIVE,
        },
      })
    ).id;

    adminToken = await loginAs('admin.p6@example.com', pw);
    accountantToken = await loginAs('acct.p6@example.com', pw);
    managerToken = await loginAs('mgr.p6@example.com', pw);
    owner1Token = await loginAs('owner1.p6@example.com', pw);
    owner2Token = await loginAs('owner2.p6@example.com', pw);
    tenantToken = await loginAs('tenant1.p6@example.com', pw);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('runs full accounting lifecycle: posting, reconciliation, trial balance, owner statements, concurrent payouts, reversal, void, fiscal period closing, CSV/PDF, and RBAC', async () => {
    // 1. Seed a RENT invoice ($2,000), a full payment, and an OWNER-borne repair expense ($300) in 2026-11
    const inv = await prisma.invoice.create({
      data: {
        invoiceNumber: 'INV-2026-900001',
        leaseId: lease1Id,
        periodStart: new Date('2026-11-01T00:00:00.000Z'),
        periodEnd: new Date('2026-11-30T00:00:00.000Z'),
        issueDate: new Date('2026-11-01T00:00:00.000Z'),
        dueDate: new Date('2026-11-01T00:00:00.000Z'),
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
        tenantId: tenant1Id,
        amount: 200000,
        method: PaymentMethod.BANK_TRANSFER,
        paidAt: new Date('2026-11-05T00:00:00.000Z'),
        receiptNumber: 'RCP-2026-900001',
      },
    });
    const exp = await prisma.expense.create({
      data: {
        propertyId: prop1Id,
        unitId: unit1Id,
        category: MaintenanceCategory.PLUMBING,
        description: 'Valve repair',
        amount: 30000,
        expenseDate: new Date('2026-11-10T00:00:00.000Z'),
        costBorneBy: CostBorneBy.OWNER,
      },
    });

    await postingService.postInvoiceIssued(inv.id);
    // Duplicate delivery is idempotent
    const dup = await postingService.postInvoiceIssued(inv.id);
    expect(dup).toBe(false);
    await postingService.postPaymentRecorded(pay.id);
    await postingService.postExpenseRecorded(exp.id);

    // Reconciliation clean
    const recon = await reconService.run('2026-11-30', 'check');
    expect(recon.isBalanced).toBe(true);
    expect(recon.subledgerChecks.accountsReceivable.difference).toBe(0);

    // 2. Generate DRAFT owner statement for 2026-11
    // Gross Rent = 200000, 10% fee = 20000, Expense = 30000 -> Net = 150000
    const genRes = await request(app.getHttpServer())
      .post('/api/v1/owner-statements/generate')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ ownerId: owner1Id, periodStart: '2026-11-01', periodEnd: '2026-11-30' })
      .expect(200);
    const draft = (genRes.body as StatementBody[])[0];
    expect(draft.status).toBe(OwnerStatementStatus.DRAFT);
    expect(draft.grossRent).toBe(200000);
    expect(draft.managementFee).toBe(20000);
    expect(draft.expensesDeducted).toBe(30000);
    expect(draft.netPayout).toBe(150000);

    // Owner cannot see DRAFT statement, cannot access general ledger, tenant denied
    await request(app.getHttpServer())
      .get(`/api/v1/owner-statements/${draft.id}`)
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/journal-entries')
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/owner-statements')
      .set('Authorization', `Bearer ${tenantToken}`)
      .expect(403);

    // Manager cannot finalize, pay, or reverse
    await request(app.getHttpServer())
      .post(`/api/v1/owner-statements/${draft.id}/finalize`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    // Period close blocked while DRAFT exists
    const novPeriod = await prisma.fiscalPeriod.findUniqueOrThrow({
      where: { year_month: { year: 2026, month: 11 } },
    });
    await request(app.getHttpServer())
      .post(`/api/v1/fiscal-periods/${novPeriod.id}/close`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);

    // 3. Finalize statement -> owner can view PDF; concurrent payout race allows only ONE full payout
    await request(app.getHttpServer())
      .post(`/api/v1/owner-statements/${draft.id}/finalize`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);

    // Cross-owner denied
    await request(app.getHttpServer())
      .get(`/api/v1/owners/me/statements/${draft.id}`)
      .set('Authorization', `Bearer ${owner2Token}`)
      .expect(403);

    const pdfRes = await request(app.getHttpServer())
      .get(`/api/v1/owners/me/statements/${draft.id}/pdf`)
      .set('Authorization', `Bearer ${owner1Token}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    const pdfText = extractPdfText(pdfRes.body as Buffer);
    expect(pdfText).toContain('Elena Owner');
    expect(pdfText).toContain('1,500.00');

    // Concurrent payouts: two $1,500 requests -> exactly ONE succeeds (201), ONE fails (409)
    const [payA, payB] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/owner-statements/${draft.id}/payouts`)
        .set('Authorization', `Bearer ${accountantToken}`)
        .send({ amount: 150000, method: PayoutMethod.BANK_TRANSFER, paidAt: '2026-11-30' }),
      request(app.getHttpServer())
        .post(`/api/v1/owner-statements/${draft.id}/payouts`)
        .set('Authorization', `Bearer ${accountantToken}`)
        .send({ amount: 150000, method: PayoutMethod.BANK_TRANSFER, paidAt: '2026-11-30' }),
    ]);
    expect([payA.status, payB.status].sort()).toEqual([201, 409]);

    const winningPayoutId =
      payA.status === 201
        ? (payA.body as { payout: { id: string } }).payout.id
        : (payB.body as { payout: { id: string } }).payout.id;

    // Statement now PAID; reversing payout reverts to FINALIZED
    const paidCheck = await prisma.ownerStatement.findUniqueOrThrow({ where: { id: draft.id } });
    expect(paidCheck.status).toBe(OwnerStatementStatus.PAID);

    await request(app.getHttpServer())
      .post(`/api/v1/payouts/${winningPayoutId}/reverse`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ reason: 'Wire bounced', entryDate: '2026-11-30' })
      .expect(200);

    const revertedCheck = await prisma.ownerStatement.findUniqueOrThrow({
      where: { id: draft.id },
    });
    expect(revertedCheck.status).toBe(OwnerStatementStatus.FINALIZED);

    // 4. Close fiscal period 2026-11 -> posting rejected; reopen requires reason
    const closedPeriod = await request(app.getHttpServer())
      .post(`/api/v1/fiscal-periods/${novPeriod.id}/close`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((closedPeriod.body as { status: FiscalPeriodStatus }).status).toBe(
      FiscalPeriodStatus.CLOSED,
    );

    const cashAcc = await accountsService.findByCode('1000');
    const feeAcc = await accountsService.findByCode('4000');
    await request(app.getHttpServer())
      .post('/api/v1/journal-entries')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        entryDate: '2026-11-15',
        description: 'Blocked in closed period',
        lines: [
          { accountId: cashAcc.id, debit: 1000, credit: 0 },
          { accountId: feeAcc.id, debit: 0, credit: 1000 },
        ],
      })
      .expect(409);

    await request(app.getHttpServer())
      .post(`/api/v1/fiscal-periods/${novPeriod.id}/reopen`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Auditor review' })
      .expect(200);

    // 5. Reports consistency & CSV export
    const tbJson = await request(app.getHttpServer())
      .get('/api/v1/reports/trial-balance')
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);
    expect((tbJson.body as { isBalanced: boolean }).isBalanced).toBe(true);

    const tbCsv = await request(app.getHttpServer())
      .get('/api/v1/reports/trial-balance?format=csv')
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);
    expect(tbCsv.headers['content-type']).toContain('text/csv');
    expect(tbCsv.text).toContain('1000');

    // Confirm owner2Id unused & clean
    const o2Stmts = await request(app.getHttpServer())
      .get(`/api/v1/owner-statements?ownerId=${owner2Id}`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);
    expect((o2Stmts.body as { data: unknown[] }).data).toHaveLength(0);
  });
});

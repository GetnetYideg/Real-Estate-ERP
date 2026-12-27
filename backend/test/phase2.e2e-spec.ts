import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  DocumentCategory,
  DocumentEntityType,
  ManagementFeeType,
  PropertyType,
  Role,
  ScreeningStatus,
  UnitStatus,
  UserStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { mkdtemp, rm } from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/common/setup/app-setup';
import { InvitationsService } from '../src/invitations/invitations.service';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';

interface LoginBody {
  accessToken: string;
  user: { id: string; email: string; role: Role; status: UserStatus };
}

interface IdEntity {
  id: string;
  userId?: string;
}

interface PaginatedBody<T> {
  data: T[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

describe('Phase 2 Core Data (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let invitationsService: InvitationsService;
  let tempUploadDir: string;

  const mailServiceMock = {
    sendInvitationEmail: jest.fn().mockResolvedValue(true),
    sendPasswordResetEmail: jest.fn().mockResolvedValue(true),
  };

  let adminToken: string;
  let managerToken: string;
  let accountantToken: string;
  let owner1Token: string;
  let owner2Token: string;
  let tenant1Token: string;
  let owner1ProfileId: string;
  let owner1UserId: string;
  let owner2ProfileId: string;
  let tenant1ProfileId: string;
  let tenant2ProfileId: string;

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

    tempUploadDir = await mkdtemp(path.join(os.tmpdir(), 'erp-uploads-test-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDbUrl;
    process.env.JWT_SECRET = 'e2e_test_jwt_secret_at_least_32_characters_long';
    process.env.JWT_EXPIRES_IN = '15m';
    process.env.COOKIE_SECURE = 'false';
    process.env.FILE_STORAGE_PATH = tempUploadDir;
    process.env.MAX_UPLOAD_SIZE_BYTES = '2048';
    process.env.CORS_ORIGINS = 'http://localhost:5173';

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
    invitationsService = app.get(InvitationsService);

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

    const pw = 'StrongPhase2Pass123!';
    const pwHash = await argon2.hash(pw, { type: argon2.argon2id });

    await prisma.user.create({
      data: {
        email: 'admin.p2@example.com',
        passwordHash: pwHash,
        role: Role.ADMIN,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Admin P2' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'mgr.p2@example.com',
        passwordHash: pwHash,
        role: Role.PROPERTY_MANAGER,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Manager P2' } },
      },
    });
    await prisma.user.create({
      data: {
        email: 'acct.p2@example.com',
        passwordHash: pwHash,
        role: Role.ACCOUNTANT,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'Accountant P2' } },
      },
    });

    const owner1 = await prisma.user.create({
      data: {
        email: 'owner1.p2@example.com',
        passwordHash: pwHash,
        role: Role.OWNER,
        status: UserStatus.ACTIVE,
        ownerProfile: { create: { name: 'Owner One', phone: '+15550001', isActive: true } },
      },
      include: { ownerProfile: true },
    });
    owner1UserId = owner1.id;
    owner1ProfileId = owner1.ownerProfile!.id;

    const owner2 = await prisma.user.create({
      data: {
        email: 'owner2.p2@example.com',
        passwordHash: pwHash,
        role: Role.OWNER,
        status: UserStatus.ACTIVE,
        ownerProfile: { create: { name: 'Owner Two', phone: '+15550002', isActive: true } },
      },
      include: { ownerProfile: true },
    });
    owner2ProfileId = owner2.ownerProfile!.id;

    const tenant1 = await prisma.user.create({
      data: {
        email: 'tenant1.p2@example.com',
        passwordHash: pwHash,
        role: Role.TENANT,
        status: UserStatus.ACTIVE,
        tenantProfile: {
          create: {
            name: 'Tenant One',
            phone: '+15551001',
            screeningStatus: ScreeningStatus.APPROVED,
          },
        },
      },
      include: { tenantProfile: true },
    });
    tenant1ProfileId = tenant1.tenantProfile!.id;

    const tenant2 = await prisma.user.create({
      data: {
        email: 'tenant2.p2@example.com',
        passwordHash: pwHash,
        role: Role.TENANT,
        status: UserStatus.ACTIVE,
        tenantProfile: {
          create: {
            name: 'Tenant Two',
            phone: '+15551002',
            screeningStatus: ScreeningStatus.PENDING,
          },
        },
      },
      include: { tenantProfile: true },
    });
    tenant2ProfileId = tenant2.tenantProfile!.id;

    adminToken = await loginAs('admin.p2@example.com', pw);
    managerToken = await loginAs('mgr.p2@example.com', pw);
    accountantToken = await loginAs('acct.p2@example.com', pw);
    owner1Token = await loginAs('owner1.p2@example.com', pw);
    owner2Token = await loginAs('owner2.p2@example.com', pw);
    tenant1Token = await loginAs('tenant1.p2@example.com', pw);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (tempUploadDir) {
      await rm(tempUploadDir, { recursive: true, force: true });
    }
  });

  it('creates owner & tenant atomically with invitations and rolls back if invitation fails', async () => {
    const ownerRes = await request(app.getHttpServer())
      .post('/api/v1/owners')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        email: 'invited.owner@example.com',
        name: 'Invited Owner',
        phone: '+15552223333',
      })
      .expect(201);

    const createdOwner = (ownerRes.body as { owner: IdEntity }).owner;
    const ownerInv = await prisma.invitation.findFirst({ where: { userId: createdOwner.userId } });
    expect(ownerInv).not.toBeNull();

    const tenantRes = await request(app.getHttpServer())
      .post('/api/v1/tenants')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ email: 'invited.tenant@example.com', name: 'Invited Tenant' })
      .expect(201);

    const createdTenant = (tenantRes.body as { tenant: IdEntity & { leaseHistory: unknown[] } })
      .tenant;
    expect(createdTenant.leaseHistory).toEqual([]);
    const tenantInv = await prisma.invitation.findFirst({
      where: { userId: createdTenant.userId },
    });
    expect(tenantInv).not.toBeNull();

    // Force invitation creation failure and verify full rollback
    const spy = jest
      .spyOn(invitationsService, 'createInvitation')
      .mockRejectedValueOnce(new Error('Simulated invitation failure'));

    await request(app.getHttpServer())
      .post('/api/v1/owners')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ email: 'rollback.owner@example.com', name: 'Rollback Owner' })
      .expect(500);

    spy.mockRestore();

    const rolledBackUser = await prisma.user.findUnique({
      where: { email: 'rollback.owner@example.com' },
    });
    expect(rolledBackUser).toBeNull();
  });

  it('enforces RBAC, ownership isolation, uniqueness, bulk rollback, occupancy rules, and soft delete', async () => {
    // OWNER and TENANT cannot create properties
    await request(app.getHttpServer())
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${owner1Token}`)
      .send({
        ownerId: owner1ProfileId,
        name: 'Blocked Prop',
        addressLine: '1 St',
        city: 'Austin',
        region: 'TX',
        country: 'US',
        type: PropertyType.HOUSE,
        managementFeeType: ManagementFeeType.FIXED,
        managementFeeValue: 10000,
      })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${tenant1Token}`)
      .send({
        ownerId: owner1ProfileId,
        name: 'Blocked Prop 2',
        addressLine: '2 St',
        city: 'Austin',
        region: 'TX',
        country: 'US',
        type: PropertyType.HOUSE,
        managementFeeType: ManagementFeeType.FIXED,
        managementFeeValue: 10000,
      })
      .expect(403);

    // ACCOUNTANT is read-only
    await request(app.getHttpServer())
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        ownerId: owner1ProfileId,
        name: 'Blocked Acct',
        addressLine: '3 St',
        city: 'Austin',
        region: 'TX',
        country: 'US',
        type: PropertyType.HOUSE,
        managementFeeType: ManagementFeeType.FIXED,
        managementFeeValue: 10000,
      })
      .expect(403);

    // PROPERTY_MANAGER creates two properties for Owner 1 and Owner 2
    const prop1Res = await request(app.getHttpServer())
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        ownerId: owner1ProfileId,
        name: 'Sunset Apartments',
        addressLine: '100 Sunset Blvd',
        city: 'Austin',
        region: 'TX',
        country: 'US',
        type: PropertyType.APARTMENT_BUILDING,
        managementFeeType: ManagementFeeType.PERCENTAGE,
        managementFeeValue: 800,
      })
      .expect(201);
    const prop1Id = (prop1Res.body as IdEntity).id;

    const prop2Res = await request(app.getHttpServer())
      .post('/api/v1/properties')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        ownerId: owner2ProfileId,
        name: 'Alpine Lofts',
        addressLine: '200 Alpine Way',
        city: 'Denver',
        region: 'CO',
        country: 'US',
        type: PropertyType.MIXED_USE,
        managementFeeType: ManagementFeeType.FIXED,
        managementFeeValue: 30000,
      })
      .expect(201);
    const prop2Id = (prop2Res.body as IdEntity).id;

    // Deactivating Owner 1 while active property exists -> 409 (both endpoints)
    await request(app.getHttpServer())
      .patch(`/api/v1/owners/${owner1ProfileId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ isActive: false })
      .expect(409);

    await request(app.getHttpServer())
      .patch(`/api/v1/users/${owner1UserId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: UserStatus.DISABLED })
      .expect(409);

    // OWNER 1 cannot view OWNER 2's property or list units -> 403
    await request(app.getHttpServer())
      .get(`/api/v1/properties/${prop2Id}`)
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/properties/${prop2Id}/units`)
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(403);

    // OWNER 1 list only returns own properties even when requesting owner2's ID
    const owner1List = (
      await request(app.getHttpServer())
        .get(`/api/v1/properties?ownerId=${owner2ProfileId}`)
        .set('Authorization', `Bearer ${owner1Token}`)
        .expect(200)
    ).body as PaginatedBody<IdEntity>;
    expect(owner1List.data).toHaveLength(1);
    expect(owner1List.data[0].id).toBe(prop1Id);

    // ACCOUNTANT can read all properties
    const acctList = (
      await request(app.getHttpServer())
        .get('/api/v1/properties?city=Austin&page=1&limit=10')
        .set('Authorization', `Bearer ${accountantToken}`)
        .expect(200)
    ).body as PaginatedBody<IdEntity>;
    expect(acctList.data).toHaveLength(1);
    expect(acctList.meta).toEqual({ page: 1, limit: 10, total: 1, totalPages: 1 });

    // Create unit 101 in prop1, duplicate fails (409), same number in prop2 succeeds (201)
    const unit101Res = await request(app.getHttpServer())
      .post(`/api/v1/properties/${prop1Id}/units`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ unitNumber: '101', floor: 1, bedrooms: 1, bathrooms: 1, baseRent: 150000 })
      .expect(201);
    const unit101Id = (unit101Res.body as IdEntity).id;

    await request(app.getHttpServer())
      .post(`/api/v1/properties/${prop1Id}/units`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ unitNumber: '101', floor: 1, bedrooms: 1, bathrooms: 1, baseRent: 150000 })
      .expect(409);

    await request(app.getHttpServer())
      .post(`/api/v1/properties/${prop2Id}/units`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ unitNumber: '101', floor: 1, bedrooms: 2, bathrooms: 1.5, baseRent: 210000 })
      .expect(201);

    // Manual transition to OCCUPIED rejected (400); VACANT <-> UNDER_MAINTENANCE succeeds
    await request(app.getHttpServer())
      .patch(`/api/v1/units/${unit101Id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ status: UnitStatus.OCCUPIED })
      .expect(400);

    await request(app.getHttpServer())
      .patch(`/api/v1/units/${unit101Id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ status: UnitStatus.UNDER_MAINTENANCE })
      .expect(200);

    // Bulk create: duplicate inside payload -> all-or-nothing rollback (409)
    await request(app.getHttpServer())
      .post(`/api/v1/properties/${prop1Id}/units/bulk`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        units: [
          { unitNumber: '201', floor: 2, bedrooms: 1, bathrooms: 1, baseRent: 160000 },
          { unitNumber: '201', floor: 2, bedrooms: 2, bathrooms: 2, baseRent: 200000 },
        ],
      })
      .expect(409);
    expect(await prisma.unit.count({ where: { propertyId: prop1Id, unitNumber: '201' } })).toBe(0);

    // Valid bulk create
    await request(app.getHttpServer())
      .post(`/api/v1/properties/${prop1Id}/units/bulk`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        units: [
          { unitNumber: '201', floor: 2, bedrooms: 1, bathrooms: 1, baseRent: 160000 },
          { unitNumber: '202', floor: 2, bedrooms: 2, bathrooms: 2, baseRent: 220000 },
        ],
      })
      .expect(201);

    // Soft-delete unit 101 and reuse unitNumber '101' in the same property
    await request(app.getHttpServer())
      .delete(`/api/v1/units/${unit101Id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    const listAfterDelete = (
      await request(app.getHttpServer())
        .get(`/api/v1/properties/${prop1Id}/units`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200)
    ).body as PaginatedBody<{ id: string; unitNumber: string }>;
    expect(listAfterDelete.data.map((u) => u.unitNumber)).not.toContain('101');

    // Reusing '101' succeeds thanks to PostgreSQL partial unique index
    const recreated101 = await request(app.getHttpServer())
      .post(`/api/v1/properties/${prop1Id}/units`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ unitNumber: '101', floor: 1, bedrooms: 1, bathrooms: 1, baseRent: 155000 })
      .expect(201);
    const recreated101Id = (recreated101.body as IdEntity).id;

    // Simulate OCCUPIED unit (as Phase 3 leases will do) -> blocks manual change & property delete
    await prisma.unit.update({
      where: { id: recreated101Id },
      data: { status: UnitStatus.OCCUPIED },
    });

    await request(app.getHttpServer())
      .patch(`/api/v1/units/${recreated101Id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ status: UnitStatus.VACANT })
      .expect(400);

    await request(app.getHttpServer())
      .delete(`/api/v1/properties/${prop1Id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);

    // Property details include unitCounts and occupancyRate
    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/properties/${prop1Id}`)
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(200);
    expect(detailRes.body).toEqual(
      expect.objectContaining({
        unitCounts: { total: 3, VACANT: 2, OCCUPIED: 1, UNDER_MAINTENANCE: 0 },
        occupancyRate: 33.33,
      }) as Record<string, unknown>,
    );

    // Rent range filter & bedrooms filter
    const filteredUnits = (
      await request(app.getHttpServer())
        .get(`/api/v1/properties/${prop1Id}/units?minRent=160000&maxRent=230000`)
        .set('Authorization', `Bearer ${owner1Token}`)
        .expect(200)
    ).body as PaginatedBody<{ unitNumber: string }>;
    expect(filteredUnits.data.map((u) => u.unitNumber).sort()).toEqual(['201', '202']);

    // Tenant ownership & limited self-edit
    await request(app.getHttpServer())
      .get(`/api/v1/tenants/${tenant2ProfileId}`)
      .set('Authorization', `Bearer ${tenant1Token}`)
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/v1/tenants/${tenant1ProfileId}`)
      .set('Authorization', `Bearer ${tenant1Token}`)
      .send({ screeningStatus: ScreeningStatus.REJECTED })
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/v1/tenants/${tenant1ProfileId}`)
      .set('Authorization', `Bearer ${tenant1Token}`)
      .send({ phone: '+15557778888', emergencyContact: 'Mom (+15557779999)' })
      .expect(200);

    // Document uploads: reject wrong extension, fake .pdf, oversized file; accept valid PDF
    await request(app.getHttpServer())
      .post('/api/v1/documents')
      .set('Authorization', `Bearer ${managerToken}`)
      .field('entityType', DocumentEntityType.PROPERTY)
      .field('entityId', prop1Id)
      .field('category', DocumentCategory.OTHER)
      .attach('file', Buffer.from('console.log(1)'), 'bad.js')
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/documents')
      .set('Authorization', `Bearer ${managerToken}`)
      .field('entityType', DocumentEntityType.PROPERTY)
      .field('entityId', prop1Id)
      .field('category', DocumentCategory.TITLE_DEED)
      .attach('file', Buffer.from('<html>not a pdf</html>'), 'disguised.pdf')
      .expect(400);

    const bigPdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(4096, 0x20)]);
    await request(app.getHttpServer())
      .post('/api/v1/documents')
      .set('Authorization', `Bearer ${managerToken}`)
      .field('entityType', DocumentEntityType.PROPERTY)
      .field('entityId', prop1Id)
      .field('category', DocumentCategory.TITLE_DEED)
      .attach('file', bigPdf, 'too-big.pdf')
      .expect(413);

    const validPdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'ascii');
    const uploadRes = await request(app.getHttpServer())
      .post('/api/v1/documents')
      .set('Authorization', `Bearer ${managerToken}`)
      .field('entityType', DocumentEntityType.PROPERTY)
      .field('entityId', prop1Id)
      .field('category', DocumentCategory.TITLE_DEED)
      .attach('file', validPdf, 'deed.pdf')
      .expect(201);
    const docId = (uploadRes.body as IdEntity).id;

    // Owner 1 can list & download own property doc; Owner 2 & Tenant 1 get 403
    const downloadRes = await request(app.getHttpServer())
      .get(`/api/v1/documents/${docId}/download`)
      .set('Authorization', `Bearer ${owner1Token}`)
      .expect(200);
    expect(downloadRes.headers['x-content-type-options']).toBe('nosniff');
    expect(downloadRes.headers['content-type']).toContain('application/pdf');

    await request(app.getHttpServer())
      .get(`/api/v1/documents/${docId}/download`)
      .set('Authorization', `Bearer ${owner2Token}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/documents?entityType=PROPERTY&entityId=${prop1Id}`)
      .set('Authorization', `Bearer ${tenant1Token}`)
      .expect(403);

    // Accountant can download read-only, cannot delete
    await request(app.getHttpServer())
      .get(`/api/v1/documents/${docId}/download`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/v1/documents/${docId}`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .delete(`/api/v1/documents/${docId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
  });
});

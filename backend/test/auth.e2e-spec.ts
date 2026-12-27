import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Role, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import request, { Response as SupertestResponse } from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { AuditAction } from '../src/audit/audit.actions';
import { configureApp } from '../src/common/setup/app-setup';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';

interface LoginBody {
  accessToken: string;
  user: {
    id: string;
    email: string;
    role: Role;
    status: UserStatus;
  };
}

interface InviteBody {
  user: {
    id: string;
    email: string;
    role: Role;
    status: UserStatus;
  };
  invitationExpiresAt: string;
  emailSent: boolean;
}

interface ErrorBody {
  statusCode: number;
  error: string;
  message: string | string[];
  path: string;
  timestamp: string;
}

function extractTokenFromUrl(url: string): string {
  const parsed = new URL(url);
  const token = parsed.searchParams.get('token');
  if (!token) {
    throw new Error(`No token found in URL: ${url}`);
  }
  return token;
}

function extractSetCookie(res: SupertestResponse, cookieName = 'refresh_token'): string {
  const raw = res.headers['set-cookie'];
  const list: string[] = Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === 'string')
    : typeof raw === 'string'
      ? [raw]
      : [];
  const match = list.find((c) => c.startsWith(`${cookieName}=`));
  if (!match) {
    throw new Error(`Cookie ${cookieName} not found in Set-Cookie headers`);
  }
  return match;
}

describe('Phase 1 Auth & RBAC (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const sentInvitations = new Map<string, string>();
  const sentResets = new Map<string, string>();

  const mailServiceMock = {
    sendInvitationEmail: jest.fn((params: { to: string; activationUrl: string }) => {
      sentInvitations.set(params.to, extractTokenFromUrl(params.activationUrl));
      return Promise.resolve(true);
    }),
    sendPasswordResetEmail: jest.fn((params: { to: string; resetUrl: string }) => {
      sentResets.set(params.to, extractTokenFromUrl(params.resetUrl));
      return Promise.resolve(true);
    }),
  };

  const adminEmail = 'admin.e2e@realestate-erp.local';
  const adminPassword = 'AdminE2ePassword123!';
  const managerEmail = 'manager.e2e@realestate-erp.local';
  const managerPassword = 'ManagerE2ePassword123!';
  let adminAccessToken: string;
  let managerAccessToken: string;
  let adminId: string;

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
    process.env.JWT_EXPIRES_IN = '15m';
    process.env.COOKIE_SECURE = 'false';
    process.env.APP_URL = 'http://localhost:5173';
    process.env.CORS_ORIGINS = 'http://localhost:5173';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: () =>
          Promise.resolve({
            totalHits: 1,
            timeToExpire: 60_000,
            isBlocked: false,
            timeToBlockExpire: 0,
          }),
      })
      .overrideProvider(MailService)
      .useValue(mailServiceMock)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app, { enableSwagger: false });
    await app.init();

    prisma = app.get(PrismaService);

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

    const adminHash = await argon2.hash(adminPassword, { type: argon2.argon2id });
    const admin = await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash: adminHash,
        role: Role.ADMIN,
        status: UserStatus.ACTIVE,
        staffProfile: { create: { name: 'E2E Admin' } },
      },
    });
    adminId = admin.id;

    const managerHash = await argon2.hash(managerPassword, { type: argon2.argon2id });
    await prisma.user.create({
      data: {
        email: managerEmail,
        passwordHash: managerHash,
        role: Role.PROPERTY_MANAGER,
        status: UserStatus.ACTIVE,
        createdById: admin.id,
        staffProfile: { create: { name: 'E2E Manager' } },
      },
    });

    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password: adminPassword })
      .expect(200);
    adminAccessToken = (adminLogin.body as LoginBody).accessToken;

    const managerLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: managerEmail, password: managerPassword })
      .expect(200);
    managerAccessToken = (managerLogin.body as LoginBody).accessToken;
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('exposes public health check at GET /api/v1/health', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toEqual(
      expect.objectContaining({ status: 'ok', database: 'up' }) as Record<string, unknown>,
    );
  });

  it('returns 401 without token on protected routes', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
    const body = res.body as ErrorBody;
    expect(body.statusCode).toBe(401);
    expect(body.path).toBe('/api/v1/auth/me');
  });

  it('prevents PROPERTY_MANAGER from inviting ADMIN, ACCOUNTANT, or PROPERTY_MANAGER (403)', async () => {
    for (const role of [Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER]) {
      await request(app.getHttpServer())
        .post('/api/v1/users/invite')
        .set('Authorization', `Bearer ${managerAccessToken}`)
        .send({ email: `blocked-${role.toLowerCase()}@example.com`, name: 'Blocked', role })
        .expect(403);
    }
  });

  it('rejects non-whitelisted properties with 400', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/users/invite')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({
        email: 'extra@example.com',
        name: 'Extra',
        role: Role.TENANT,
        unexpectedField: 'nope',
      })
      .expect(400);
  });

  it('invites a TENANT, blocks duplicate email (409), blocks PENDING login, resends, activates, and rejects reused/expired tokens', async () => {
    const tenantEmail = 'tenant.e2e@example.com';

    const inviteRes = await request(app.getHttpServer())
      .post('/api/v1/users/invite')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({ email: tenantEmail, name: 'E2E Tenant', role: Role.TENANT, phone: '+15551112222' })
      .expect(201);

    const inviteBody = inviteRes.body as InviteBody;
    expect(inviteBody.user.status).toBe(UserStatus.PENDING);
    const tenantId = inviteBody.user.id;
    const firstToken = sentInvitations.get(tenantEmail);
    expect(firstToken).toBeDefined();

    // Duplicate email -> 409
    await request(app.getHttpServer())
      .post('/api/v1/users/invite')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ email: tenantEmail, name: 'Duplicate', role: Role.TENANT })
      .expect(409);

    // PENDING user cannot log in; returns same error as wrong password & unknown email
    const pendingErr = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: tenantEmail, password: 'SomeValidPassword123!' })
        .expect(401)
    ).body as ErrorBody;

    const unknownErr = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'does.not.exist@example.com', password: 'SomeValidPassword123!' })
        .expect(401)
    ).body as ErrorBody;

    const wrongPwErr = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: adminEmail, password: 'CompletelyWrongPassword!' })
        .expect(401)
    ).body as ErrorBody;

    expect(pendingErr.message).toBe(unknownErr.message);
    expect(wrongPwErr.message).toBe(unknownErr.message);

    // Resend invalidates old token and issues a new one
    await request(app.getHttpServer())
      .post(`/api/v1/users/${tenantId}/resend-invitation`)
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .expect(200);

    const secondToken = sentInvitations.get(tenantEmail);
    expect(secondToken).toBeDefined();
    expect(secondToken).not.toBe(firstToken);

    // Old token rejected
    await request(app.getHttpServer())
      .post('/api/v1/auth/activate')
      .send({ token: firstToken, password: 'ValidTenantPassword123!' })
      .expect(400);

    // Weak / common password rejected
    await request(app.getHttpServer())
      .post('/api/v1/auth/activate')
      .send({ token: secondToken, password: 'password123' })
      .expect(400);

    // Activation with new token succeeds
    const tenantPassword = 'ValidTenantPassword123!';
    await request(app.getHttpServer())
      .post('/api/v1/auth/activate')
      .send({ token: secondToken, password: tenantPassword })
      .expect(200);

    // Reusing already-used activation token fails
    await request(app.getHttpServer())
      .post('/api/v1/auth/activate')
      .send({ token: secondToken, password: tenantPassword })
      .expect(400);

    // Activated tenant can log in and receives httpOnly SameSite=Strict cookie
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: tenantEmail, password: tenantPassword })
      .expect(200);

    const tenantLoginBody = loginRes.body as LoginBody;
    expect(tenantLoginBody.user.status).toBe(UserStatus.ACTIVE);
    const cookieHeader = extractSetCookie(loginRes);
    expect(cookieHeader.toLowerCase()).toContain('httponly');
    expect(cookieHeader.toLowerCase()).toContain('samesite=strict');

    // Wrong role (TENANT) on ADMIN/MANAGER route -> 403
    await request(app.getHttpServer())
      .post('/api/v1/users/invite')
      .set('Authorization', `Bearer ${tenantLoginBody.accessToken}`)
      .send({ email: 'nope@example.com', name: 'Nope', role: Role.OWNER })
      .expect(403);

    // Expired invitation token rejected
    const expiredEmail = 'expired.e2e@example.com';
    const expiredInvite = await request(app.getHttpServer())
      .post('/api/v1/users/invite')
      .set('Authorization', `Bearer ${managerAccessToken}`)
      .send({ email: expiredEmail, name: 'Expired User', role: Role.OWNER })
      .expect(201);
    const expiredUserId = (expiredInvite.body as InviteBody).user.id;
    const expiredToken = sentInvitations.get(expiredEmail);
    await prisma.invitation.updateMany({
      where: { userId: expiredUserId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    await request(app.getHttpServer())
      .post('/api/v1/auth/activate')
      .send({ token: expiredToken, password: 'ValidOwnerPassword123!' })
      .expect(400);
  });

  it('rotates refresh tokens and revokes ALL sessions on reuse of an old token', async () => {
    const email = 'tenant.e2e@example.com';
    const password = 'ValidTenantPassword123!';

    // Session 1
    const session1 = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const cookie1 = extractSetCookie(session1);

    // Session 2 (parallel device)
    const session2 = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const cookie2 = extractSetCookie(session2);

    // Rotate session 1
    const rotated = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1)
      .expect(200);
    const cookie1New = extractSetCookie(rotated);
    expect(cookie1New).not.toBe(cookie1);

    // Reuse old cookie1 -> triggers revocation of ALL sessions
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1)
      .expect(401);

    // Both rotated session 1 AND session 2 must now be revoked
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1New)
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie2)
      .expect(401);
  });

  it('supports forgot-password/reset-password revoking sessions and prevents disabled users from logging in or refreshing', async () => {
    const email = 'tenant.e2e@example.com';
    const oldPassword = 'ValidTenantPassword123!';
    const newPassword = 'ResetTenantPassword456!';

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: oldPassword })
      .expect(200);
    const loginBody = loginRes.body as LoginBody;
    const tenantCookie = extractSetCookie(loginRes);

    // Generic response for both unknown and existing email
    const forgotUnknown = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'unknown@example.com' })
      .expect(200);
    const forgotKnown = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ email })
      .expect(200);
    expect(forgotKnown.body).toEqual(forgotUnknown.body);

    const resetToken = sentResets.get(email);
    expect(resetToken).toBeDefined();

    await request(app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .send({ token: resetToken, newPassword })
      .expect(200);

    // Existing refresh token revoked after password reset
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', tenantCookie)
      .expect(401);

    // Login with new password succeeds
    const relogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: newPassword })
      .expect(200);
    const reloginBody = relogin.body as LoginBody;
    const reloginCookie = extractSetCookie(relogin);

    // ADMIN disables the tenant
    await request(app.getHttpServer())
      .patch(`/api/v1/users/${loginBody.user.id}/status`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: UserStatus.DISABLED })
      .expect(200);

    // Disabled user cannot access /me, log in, or refresh
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${reloginBody.accessToken}`)
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: newPassword })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', reloginCookie)
      .expect(401);

    // Verify key audit events were persisted
    const auditActions = (await prisma.auditLog.findMany({ select: { action: true } })).map(
      (row) => row.action,
    );
    expect(auditActions).toEqual(
      expect.arrayContaining([
        AuditAction.USER_INVITED,
        AuditAction.INVITATION_FORBIDDEN,
        AuditAction.INVITATION_RESENT,
        AuditAction.ACCOUNT_ACTIVATED,
        AuditAction.LOGIN_SUCCESS,
        AuditAction.LOGIN_FAILED,
        AuditAction.REFRESH_TOKEN_REUSED,
        AuditAction.PASSWORD_RESET_REQUESTED,
        AuditAction.PASSWORD_RESET_COMPLETED,
        AuditAction.USER_DISABLED,
      ]),
    );

    // Sanity check: admin cannot disable self
    await request(app.getHttpServer())
      .patch(`/api/v1/users/${adminId}/status`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: UserStatus.DISABLED })
      .expect(400);
  });
});

import { PrismaClient, Role, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  const name = process.env.SEED_ADMIN_NAME?.trim() || 'System Admin';
  const phone = process.env.SEED_ADMIN_PHONE?.trim() || null;

  if (!email || !password) {
    throw new Error('SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD must be set before running seed.');
  }

  if (password.length < 10) {
    throw new Error('SEED_ADMIN_PASSWORD must be at least 10 characters.');
  }

  const existing = await prisma.user.findUnique({ where: { email } });

  if (existing) {
    console.log(`Seed skipped: admin user ${email} already exists.`);
    return;
  }

  const passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
  });

  await prisma.$transaction(async (tx) => {
    const admin = await tx.user.create({
      data: {
        email,
        passwordHash,
        role: Role.ADMIN,
        status: UserStatus.ACTIVE,
        staffProfile: {
          create: {
            name,
            phone,
            jobTitle: 'System Administrator',
          },
        },
      },
    });

    await tx.auditLog.create({
      data: {
        userId: admin.id,
        action: 'USER_SEEDED',
        entity: 'User',
        entityId: admin.id,
        after: {
          email: admin.email,
          role: admin.role,
          status: admin.status,
        },
      },
    });
  });

  console.log(`Seeded ADMIN user: ${email}`);
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

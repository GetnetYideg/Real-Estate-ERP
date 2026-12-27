import {
  CostBorneBy,
  DepositStatus,
  ExpenseStatus,
  FiscalPeriodStatus,
  InvoiceLineType,
  InvoiceStatus,
  InvoiceType,
  LateFeeOwnership,
  LateFeeType,
  LeaseStatus,
  MaintenanceCategory,
  ManagementFeeType,
  PaymentMethod,
  PaymentStatus,
  PayoutMethod,
  PrismaClient,
  PropertyType,
  Role,
  ScreeningStatus,
  UnitStatus,
  UserStatus,
  VendorQuoteStatus,
  WorkOrderEventType,
  WorkOrderPriority,
  WorkOrderStatus,
} from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../src/audit/audit.service';
import { BillingSettingsService } from '../src/billing/billing-settings.service';
import { NumberSequenceService } from '../src/billing/number-sequence.service';
import { AccountingSettingsService } from '../src/accounting/accounting-settings.service';
import { AccountsService } from '../src/accounting/accounts.service';
import { LedgerReconciliationService } from '../src/accounting/ledger-reconciliation.service';
import { LedgerService } from '../src/accounting/ledger.service';
import { OwnerStatementsService } from '../src/accounting/owner-statements.service';
import { PostingService } from '../src/accounting/posting.service';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

async function ensureAdmin(): Promise<string> {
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
    return existing.id;
  }

  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

  const admin = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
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
        userId: created.id,
        action: 'USER_SEEDED',
        entity: 'User',
        entityId: created.id,
        after: {
          email: created.email,
          role: created.role,
          status: created.status,
        },
      },
    });

    return created;
  });

  console.log(`Seeded ADMIN user: ${email}`);
  return admin.id;
}

async function ensureDemoStaff(
  adminId: string,
  passwordHash: string,
  data: { email: string; role: Role; name: string; phone: string; jobTitle: string },
): Promise<void> {
  const existing = await prisma.user.findUnique({ where: { email: data.email } });
  if (existing) {
    return;
  }

  await prisma.user.create({
    data: {
      email: data.email,
      passwordHash,
      role: data.role,
      status: UserStatus.ACTIVE,
      createdById: adminId,
      staffProfile: {
        create: {
          name: data.name,
          phone: data.phone,
          jobTitle: data.jobTitle,
        },
      },
    },
  });
  console.log(`Seeded demo ${data.role}: ${data.email}`);
}

async function ensureDemoOwner(
  adminId: string,
  passwordHash: string,
  data: {
    email: string;
    name: string;
    phone: string;
    address: string;
    bankDetails: { bankName: string; accountLast4: string };
  },
): Promise<string> {
  const existing = await prisma.user.findUnique({
    where: { email: data.email },
    include: { ownerProfile: true },
  });
  if (existing?.ownerProfile) {
    return existing.ownerProfile.id;
  }

  const created = await prisma.user.create({
    data: {
      email: data.email,
      passwordHash,
      role: Role.OWNER,
      status: UserStatus.ACTIVE,
      createdById: adminId,
      ownerProfile: {
        create: {
          name: data.name,
          phone: data.phone,
          address: data.address,
          bankDetails: data.bankDetails,
          isActive: true,
        },
      },
    },
    include: { ownerProfile: true },
  });

  console.log(`Seeded demo OWNER: ${data.email}`);
  return created.ownerProfile!.id;
}

async function ensureDemoTenant(
  adminId: string,
  passwordHash: string,
  data: {
    email: string;
    name: string;
    phone: string;
    nationalId: string;
    emergencyContact: string;
    screeningStatus: ScreeningStatus;
    screeningNotes: string;
  },
): Promise<void> {
  const existing = await prisma.user.findUnique({ where: { email: data.email } });
  if (existing) {
    return;
  }

  await prisma.user.create({
    data: {
      email: data.email,
      passwordHash,
      role: Role.TENANT,
      status: UserStatus.ACTIVE,
      createdById: adminId,
      tenantProfile: {
        create: {
          name: data.name,
          phone: data.phone,
          nationalId: data.nationalId,
          emergencyContact: data.emergencyContact,
          screeningStatus: data.screeningStatus,
          screeningNotes: data.screeningNotes,
        },
      },
    },
  });
  console.log(`Seeded demo TENANT: ${data.email}`);
}

interface DemoUnitSpec {
  unitNumber: string;
  floor: number;
  bedrooms: number;
  bathrooms: string;
  sizeSqm: string;
  baseRent: number;
  amenities: string[];
  status: UnitStatus;
}

async function ensureDemoProperty(data: {
  ownerId: string;
  name: string;
  addressLine: string;
  city: string;
  region: string;
  country: string;
  type: PropertyType;
  description: string;
  managementFeeType: ManagementFeeType;
  managementFeeValue: number;
  latitude: string;
  longitude: string;
  units: DemoUnitSpec[];
}): Promise<void> {
  const existing = await prisma.property.findFirst({
    where: {
      ownerId: data.ownerId,
      name: data.name,
      deletedAt: null,
    },
  });

  if (existing) {
    return;
  }

  await prisma.$transaction(async (tx) => {
    const property = await tx.property.create({
      data: {
        ownerId: data.ownerId,
        name: data.name,
        addressLine: data.addressLine,
        city: data.city,
        region: data.region,
        country: data.country,
        type: data.type,
        description: data.description,
        managementFeeType: data.managementFeeType,
        managementFeeValue: data.managementFeeValue,
        latitude: data.latitude,
        longitude: data.longitude,
        isActive: true,
      },
    });

    await tx.unit.createMany({
      data: data.units.map((unit) => ({
        propertyId: property.id,
        unitNumber: unit.unitNumber,
        floor: unit.floor,
        bedrooms: unit.bedrooms,
        bathrooms: unit.bathrooms,
        sizeSqm: unit.sizeSqm,
        baseRent: unit.baseRent,
        amenities: unit.amenities,
        status: unit.status,
      })),
    });
  });

  console.log(`Seeded demo property: ${data.name} (${data.units.length} units)`);
}

async function seedDemoData(adminId: string): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    console.log('Skipping demo data seed in production.');
    return;
  }

  const demoPassword = process.env.SEED_DEMO_PASSWORD || 'DemoPass123!Erp';
  const passwordHash = await argon2.hash(demoPassword, { type: argon2.argon2id });

  await ensureDemoStaff(adminId, passwordHash, {
    email: 'manager@realestate-erp.local',
    role: Role.PROPERTY_MANAGER,
    name: 'Jordan Lee',
    phone: '+15550100001',
    jobTitle: 'Property Manager',
  });

  await ensureDemoStaff(adminId, passwordHash, {
    email: 'accountant@realestate-erp.local',
    role: Role.ACCOUNTANT,
    name: 'Taylor Morgan',
    phone: '+15550100002',
    jobTitle: 'Senior Accountant',
  });

  const owner1Id = await ensureDemoOwner(adminId, passwordHash, {
    email: 'owner1@realestate-erp.local',
    name: 'Harborview Holdings LLC',
    phone: '+15550200001',
    address: '100 Congress Ave, Suite 400, Austin, TX',
    bankDetails: { bankName: 'First National Bank', accountLast4: '4821' },
  });

  const owner2Id = await ensureDemoOwner(adminId, passwordHash, {
    email: 'owner2@realestate-erp.local',
    name: 'Elena Rostova',
    phone: '+15550200002',
    address: '450 17th St, Denver, CO',
    bankDetails: { bankName: 'Summit Trust Bank', accountLast4: '9304' },
  });

  await ensureDemoProperty({
    ownerId: owner1Id,
    name: 'Oakwood Residences',
    addressLine: '240 Oakwood Dr',
    city: 'Austin',
    region: 'TX',
    country: 'US',
    type: PropertyType.APARTMENT_BUILDING,
    description: 'Modern mid-rise apartment building close to downtown transit.',
    managementFeeType: ManagementFeeType.PERCENTAGE,
    managementFeeValue: 800, // 8.00%
    latitude: '30.267153',
    longitude: '-97.743057',
    units: [
      {
        unitNumber: '101',
        floor: 1,
        bedrooms: 1,
        bathrooms: '1.0',
        sizeSqm: '58.50',
        baseRent: 145000,
        amenities: ['AC', 'Dishwasher', 'Balcony'],
        status: UnitStatus.OCCUPIED,
      },
      {
        unitNumber: '102',
        floor: 1,
        bedrooms: 2,
        bathrooms: '1.5',
        sizeSqm: '82.00',
        baseRent: 185000,
        amenities: ['AC', 'Dishwasher', 'Parking'],
        status: UnitStatus.VACANT,
      },
      {
        unitNumber: '201',
        floor: 2,
        bedrooms: 1,
        bathrooms: '1.0',
        sizeSqm: '60.00',
        baseRent: 150000,
        amenities: ['AC', 'Balcony'],
        status: UnitStatus.OCCUPIED,
      },
      {
        unitNumber: '202',
        floor: 2,
        bedrooms: 2,
        bathrooms: '2.0',
        sizeSqm: '88.00',
        baseRent: 195000,
        amenities: ['AC', 'Washer/Dryer', 'Parking'],
        status: UnitStatus.UNDER_MAINTENANCE,
      },
      {
        unitNumber: '301',
        floor: 3,
        bedrooms: 2,
        bathrooms: '2.0',
        sizeSqm: '90.00',
        baseRent: 205000,
        amenities: ['AC', 'Washer/Dryer', 'Balcony'],
        status: UnitStatus.OCCUPIED,
      },
      {
        unitNumber: '302',
        floor: 3,
        bedrooms: 3,
        bathrooms: '2.0',
        sizeSqm: '115.00',
        baseRent: 255000,
        amenities: ['AC', 'Washer/Dryer', 'Parking', 'Gym'],
        status: UnitStatus.VACANT,
      },
    ],
  });

  await ensureDemoProperty({
    ownerId: owner1Id,
    name: 'Cedar Duplex Homes',
    addressLine: '88 Cedar Ln',
    city: 'Austin',
    region: 'TX',
    country: 'US',
    type: PropertyType.HOUSE,
    description: 'Renovated family duplex with fenced backyards.',
    managementFeeType: ManagementFeeType.FIXED,
    managementFeeValue: 25000, // $250.00
    latitude: '30.285000',
    longitude: '-97.720000',
    units: [
      {
        unitNumber: 'A',
        floor: 1,
        bedrooms: 3,
        bathrooms: '2.5',
        sizeSqm: '142.00',
        baseRent: 270000,
        amenities: ['Garden', 'Garage', 'Pet Friendly'],
        status: UnitStatus.OCCUPIED,
      },
      {
        unitNumber: 'B',
        floor: 1,
        bedrooms: 3,
        bathrooms: '2.5',
        sizeSqm: '142.00',
        baseRent: 270000,
        amenities: ['Garden', 'Garage'],
        status: UnitStatus.VACANT,
      },
    ],
  });

  await ensureDemoProperty({
    ownerId: owner2Id,
    name: 'Mile High Plaza',
    addressLine: '1200 Market St',
    city: 'Denver',
    region: 'CO',
    country: 'US',
    type: PropertyType.COMMERCIAL,
    description: 'Ground-floor retail and boutique office suites.',
    managementFeeType: ManagementFeeType.PERCENTAGE,
    managementFeeValue: 650, // 6.50%
    latitude: '39.749500',
    longitude: '-104.999900',
    units: [
      {
        unitNumber: 'S-100',
        floor: 1,
        bedrooms: 0,
        bathrooms: '1.0',
        sizeSqm: '180.00',
        baseRent: 420000,
        amenities: ['Storefront', 'HVAC', 'Security'],
        status: UnitStatus.OCCUPIED,
      },
      {
        unitNumber: 'S-101',
        floor: 1,
        bedrooms: 0,
        bathrooms: '1.0',
        sizeSqm: '120.00',
        baseRent: 310000,
        amenities: ['Storefront', 'HVAC'],
        status: UnitStatus.VACANT,
      },
      {
        unitNumber: 'S-200',
        floor: 2,
        bedrooms: 0,
        bathrooms: '2.0',
        sizeSqm: '210.00',
        baseRent: 480000,
        amenities: ['Fiber Internet', 'Conference Room', 'Parking'],
        status: UnitStatus.OCCUPIED,
      },
      {
        unitNumber: 'S-201',
        floor: 2,
        bedrooms: 0,
        bathrooms: '1.0',
        sizeSqm: '95.00',
        baseRent: 240000,
        amenities: ['Fiber Internet', 'HVAC'],
        status: UnitStatus.UNDER_MAINTENANCE,
      },
    ],
  });

  await ensureDemoProperty({
    ownerId: owner2Id,
    name: 'Pinecrest Commons',
    addressLine: '510 Pinecrest Blvd',
    city: 'Seattle',
    region: 'WA',
    country: 'US',
    type: PropertyType.MIXED_USE,
    description: 'Mixed-use complex with residential lofts above neighborhood cafes.',
    managementFeeType: ManagementFeeType.PERCENTAGE,
    managementFeeValue: 750, // 7.50%
    latitude: '47.606209',
    longitude: '-122.332069',
    units: [
      {
        unitNumber: 'R-01',
        floor: 1,
        bedrooms: 0,
        bathrooms: '1.0',
        sizeSqm: '110.00',
        baseRent: 320000,
        amenities: ['Street Access', 'HVAC'],
        status: UnitStatus.OCCUPIED,
      },
      {
        unitNumber: 'R-02',
        floor: 1,
        bedrooms: 0,
        bathrooms: '1.0',
        sizeSqm: '98.00',
        baseRent: 295000,
        amenities: ['Street Access', 'HVAC'],
        status: UnitStatus.VACANT,
      },
      {
        unitNumber: '2A',
        floor: 2,
        bedrooms: 1,
        bathrooms: '1.0',
        sizeSqm: '55.00',
        baseRent: 165000,
        amenities: ['Dishwasher', 'Bike Storage'],
        status: UnitStatus.OCCUPIED,
      },
      {
        unitNumber: '2B',
        floor: 2,
        bedrooms: 1,
        bathrooms: '1.0',
        sizeSqm: '55.00',
        baseRent: 165000,
        amenities: ['Dishwasher', 'Bike Storage'],
        status: UnitStatus.VACANT,
      },
      {
        unitNumber: '3A',
        floor: 3,
        bedrooms: 2,
        bathrooms: '2.0',
        sizeSqm: '84.00',
        baseRent: 225000,
        amenities: ['Washer/Dryer', 'Balcony', 'View'],
        status: UnitStatus.OCCUPIED,
      },
      {
        unitNumber: '3B',
        floor: 3,
        bedrooms: 2,
        bathrooms: '1.5',
        sizeSqm: '79.00',
        baseRent: 215000,
        amenities: ['Washer/Dryer', 'Bike Storage'],
        status: UnitStatus.VACANT,
      },
      {
        unitNumber: '4A',
        floor: 4,
        bedrooms: 2,
        bathrooms: '2.0',
        sizeSqm: '92.00',
        baseRent: 245000,
        amenities: ['Washer/Dryer', 'Balcony', 'Parking'],
        status: UnitStatus.UNDER_MAINTENANCE,
      },
      {
        unitNumber: '4B',
        floor: 4,
        bedrooms: 1,
        bathrooms: '1.0',
        sizeSqm: '58.00',
        baseRent: 175000,
        amenities: ['Dishwasher', 'Balcony'],
        status: UnitStatus.VACANT,
      },
    ],
  });

  const tenants = [
    {
      email: 'tenant1@realestate-erp.local',
      name: 'Maya Patel',
      phone: '+15550300001',
      nationalId: 'ID-10001',
      emergencyContact: 'Rohan Patel (+15550390001)',
      screeningStatus: ScreeningStatus.APPROVED,
      screeningNotes: 'Verified employment and references.',
    },
    {
      email: 'tenant2@realestate-erp.local',
      name: 'Liam Carter',
      phone: '+15550300002',
      nationalId: 'ID-10002',
      emergencyContact: 'Sarah Carter (+15550390002)',
      screeningStatus: ScreeningStatus.APPROVED,
      screeningNotes: 'Strong credit and prior landlord reference.',
    },
    {
      email: 'tenant3@realestate-erp.local',
      name: 'Sofia Alvarez',
      phone: '+15550300003',
      nationalId: 'ID-10003',
      emergencyContact: 'Diego Alvarez (+15550390003)',
      screeningStatus: ScreeningStatus.IN_REVIEW,
      screeningNotes: 'Awaiting income verification letter.',
    },
    {
      email: 'tenant4@realestate-erp.local',
      name: 'Noah Kim',
      phone: '+15550300004',
      nationalId: 'ID-10004',
      emergencyContact: 'Grace Kim (+15550390004)',
      screeningStatus: ScreeningStatus.PENDING,
      screeningNotes: 'Invitation accepted; screening not yet started.',
    },
    {
      email: 'tenant5@realestate-erp.local',
      name: 'Amara Okafor',
      phone: '+15550300005',
      nationalId: 'ID-10005',
      emergencyContact: 'Chidi Okafor (+15550390005)',
      screeningStatus: ScreeningStatus.REJECTED,
      screeningNotes: 'Did not meet minimum income criteria.',
    },
  ];

  for (const tenant of tenants) {
    await ensureDemoTenant(adminId, passwordHash, tenant);
  }

  await seedDemoLeases(adminId);
}

function utcDateOffset(daysFromToday: number): Date {
  const now = new Date();
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(base + daysFromToday * 86_400_000);
}

async function seedDemoLeases(adminId: string): Promise<void> {
  const existingLeaseCount = await prisma.lease.count();
  if (existingLeaseCount > 0) {
    console.log(`Seed skipped: ${existingLeaseCount} lease(s) already exist.`);
    return;
  }

  const findUnit = async (propertyName: string, unitNumber: string) => {
    return prisma.unit.findFirst({
      where: {
        unitNumber,
        deletedAt: null,
        property: { name: propertyName, deletedAt: null },
      },
    });
  };

  const findTenant = async (email: string) => {
    const user = await prisma.user.findUnique({
      where: { email },
      include: { tenantProfile: true },
    });
    return user?.tenantProfile ?? null;
  };

  const specs: Array<{
    propertyName: string;
    unitNumber: string;
    tenantEmail: string;
    startOffsetDays: number;
    endOffsetDays: number;
    rentAmount: number;
    depositAmount: number;
    billingDay: number;
    status: LeaseStatus;
    terms: string;
    terminatedOffsetDays?: number;
    terminationReason?: string;
    deposit?: {
      status: DepositStatus;
      deductedAmount: number;
      refundedAmount: number;
      deductionReason?: string;
    };
  }> = [
    {
      propertyName: 'Oakwood Residences',
      unitNumber: '101',
      tenantEmail: 'tenant1@realestate-erp.local',
      startOffsetDays: -180,
      endOffsetDays: 185,
      rentAmount: 145000,
      depositAmount: 145000,
      billingDay: 1,
      status: LeaseStatus.ACTIVE,
      terms: 'Standard 12-month residential lease. No smoking indoors.',
      deposit: { status: DepositStatus.HELD, deductedAmount: 0, refundedAmount: 0 },
    },
    {
      propertyName: 'Oakwood Residences',
      unitNumber: '201',
      tenantEmail: 'tenant2@realestate-erp.local',
      startOffsetDays: -150,
      endOffsetDays: 215,
      rentAmount: 150000,
      depositAmount: 150000,
      billingDay: 1,
      status: LeaseStatus.ACTIVE,
      terms: 'Standard 12-month residential lease. Utilities billed separately.',
      deposit: { status: DepositStatus.HELD, deductedAmount: 0, refundedAmount: 0 },
    },
    {
      propertyName: 'Oakwood Residences',
      unitNumber: '301',
      tenantEmail: 'tenant3@realestate-erp.local',
      startOffsetDays: -340,
      endOffsetDays: 25,
      rentAmount: 205000,
      depositAmount: 205000,
      billingDay: 5,
      status: LeaseStatus.EXPIRING,
      terms: 'Standard 12-month residential lease approaching renewal window.',
      deposit: { status: DepositStatus.HELD, deductedAmount: 0, refundedAmount: 0 },
    },
    {
      propertyName: 'Cedar Duplex Homes',
      unitNumber: 'A',
      tenantEmail: 'tenant4@realestate-erp.local',
      startOffsetDays: -120,
      endOffsetDays: 245,
      rentAmount: 270000,
      depositAmount: 270000,
      billingDay: 1,
      status: LeaseStatus.ACTIVE,
      terms: 'Single-family duplex lease. Tenant maintains lawn care.',
      deposit: { status: DepositStatus.HELD, deductedAmount: 0, refundedAmount: 0 },
    },
    {
      propertyName: 'Mile High Plaza',
      unitNumber: 'S-100',
      tenantEmail: 'tenant1@realestate-erp.local',
      startOffsetDays: -90,
      endOffsetDays: 275,
      rentAmount: 420000,
      depositAmount: 840000,
      billingDay: 1,
      status: LeaseStatus.ACTIVE,
      terms: 'Commercial retail suite lease. Operating hours 07:00-22:00.',
      deposit: { status: DepositStatus.HELD, deductedAmount: 0, refundedAmount: 0 },
    },
    {
      propertyName: 'Pinecrest Commons',
      unitNumber: '2A',
      tenantEmail: 'tenant2@realestate-erp.local',
      startOffsetDays: 14,
      endOffsetDays: 379,
      rentAmount: 165000,
      depositAmount: 165000,
      billingDay: 1,
      status: LeaseStatus.DRAFT,
      terms: 'Pending final move-in inspection and signature.',
    },
    {
      propertyName: 'Pinecrest Commons',
      unitNumber: '3A',
      tenantEmail: 'tenant4@realestate-erp.local',
      startOffsetDays: -380,
      endOffsetDays: -15,
      rentAmount: 225000,
      depositAmount: 225000,
      billingDay: 1,
      status: LeaseStatus.EXPIRED,
      terms: 'Completed 12-month lease.',
      deposit: { status: DepositStatus.REFUNDED, deductedAmount: 0, refundedAmount: 225000 },
    },
    {
      propertyName: 'Pinecrest Commons',
      unitNumber: 'R-01',
      tenantEmail: 'tenant5@realestate-erp.local',
      startOffsetDays: -240,
      endOffsetDays: 125,
      rentAmount: 320000,
      depositAmount: 320000,
      billingDay: 1,
      status: LeaseStatus.TERMINATED,
      terms: 'Early termination agreed mutually with minor wall repair deduction.',
      terminatedOffsetDays: -10,
      terminationReason: 'Tenant relocated out of state.',
      deposit: {
        status: DepositStatus.PARTIALLY_REFUNDED,
        deductedAmount: 45000,
        refundedAmount: 275000,
        deductionReason: 'Interior wall repainting and deep cleaning',
      },
    },
  ];

  const occupiedUnitIds = new Set<string>();

  await prisma.$transaction(async (tx) => {
    for (const spec of specs) {
      const unit = await findUnit(spec.propertyName, spec.unitNumber);
      const tenant = await findTenant(spec.tenantEmail);
      if (!unit || !tenant) {
        continue;
      }

      const lease = await tx.lease.create({
        data: {
          unitId: unit.id,
          tenantId: tenant.id,
          startDate: utcDateOffset(spec.startOffsetDays),
          endDate: utcDateOffset(spec.endOffsetDays),
          rentAmount: spec.rentAmount,
          depositAmount: spec.depositAmount,
          billingDay: spec.billingDay,
          currency: 'USD',
          status: spec.status,
          terms: spec.terms,
          terminatedAt:
            spec.terminatedOffsetDays !== undefined
              ? utcDateOffset(spec.terminatedOffsetDays)
              : null,
          terminationReason: spec.terminationReason ?? null,
          createdById: adminId,
        },
      });

      if (spec.deposit) {
        const isSettled =
          spec.deposit.status === DepositStatus.REFUNDED ||
          spec.deposit.status === DepositStatus.PARTIALLY_REFUNDED ||
          spec.deposit.status === DepositStatus.FORFEITED;

        const deposit = await tx.deposit.create({
          data: {
            leaseId: lease.id,
            amount: spec.depositAmount,
            status: spec.deposit.status,
            deductedAmount: spec.deposit.deductedAmount,
            refundedAmount: spec.deposit.refundedAmount,
            settledAt: isSettled ? utcDateOffset(spec.terminatedOffsetDays ?? -10) : null,
          },
        });

        if (spec.deposit.deductedAmount > 0 && spec.deposit.deductionReason) {
          await tx.depositDeduction.create({
            data: {
              depositId: deposit.id,
              reason: spec.deposit.deductionReason,
              amount: spec.deposit.deductedAmount,
            },
          });
        }
      }

      if (spec.status === LeaseStatus.ACTIVE || spec.status === LeaseStatus.EXPIRING) {
        occupiedUnitIds.add(unit.id);
      }
    }

    // Reconcile demo unit statuses so OCCUPIED strictly matches ACTIVE/EXPIRING leases.
    const nonMaintenanceUnits = await tx.unit.findMany({
      where: {
        deletedAt: null,
        status: { not: UnitStatus.UNDER_MAINTENANCE },
      },
      select: { id: true, status: true },
    });

    for (const unit of nonMaintenanceUnits) {
      const targetStatus = occupiedUnitIds.has(unit.id) ? UnitStatus.OCCUPIED : UnitStatus.VACANT;
      if (unit.status !== targetStatus) {
        await tx.unit.update({
          where: { id: unit.id },
          data: { status: targetStatus },
        });
      }
    }
  });

  console.log(`Seeded ${specs.length} demo leases and reconciled unit statuses.`);
}

async function seedDemoBilling(adminId: string): Promise<void> {
  await prisma.billingSettings.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      gracePeriodDays: 5,
      lateFeeType: LateFeeType.FLAT,
      lateFeeValue: 5000, // $50.00
      lateFeeCap: 15000, // $150.00
      invoiceLeadDays: 5,
      currency: 'USD',
      invoiceNumberPrefix: 'INV',
      receiptNumberPrefix: 'RCP',
      exemptDepositFromLateFee: true,
      overpaymentAsCredit: true,
    },
  });

  const existingInvoices = await prisma.invoice.count();
  if (existingInvoices > 0) {
    console.log(`Seed skipped: ${existingInvoices} invoice(s) already exist.`);
    return;
  }

  const activeLeases = await prisma.lease.findMany({
    where: { status: { in: [LeaseStatus.ACTIVE, LeaseStatus.EXPIRING] } },
    orderBy: { startDate: 'asc' },
    include: { deposit: true },
  });

  if (activeLeases.length === 0) {
    return;
  }

  const now = new Date();
  const monthStart = (offsetMonths: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offsetMonths, 1));
  const monthEnd = (offsetMonths: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offsetMonths + 1, 0));
  const year = now.getUTCFullYear();

  let invSeq = 1;
  let rcpSeq = 1;
  const nextInv = () => `INV-${year}-${String(invSeq++).padStart(6, '0')}`;
  const nextRcp = () => `RCP-${year}-${String(rcpSeq++).padStart(6, '0')}`;

  await prisma.$transaction(async (tx) => {
    // Lease 0: 2 months ago PAID, 1 month ago PAID, current month ISSUED
    const l0 = activeLeases[0];
    if (l0) {
      if (l0.deposit) {
        await tx.deposit.update({
          where: { id: l0.deposit.id },
          data: { status: DepositStatus.HELD, paidAt: utcDateOffset(-170) },
        });
      }
      for (const offset of [-2, -1]) {
        const inv = await tx.invoice.create({
          data: {
            invoiceNumber: nextInv(),
            leaseId: l0.id,
            periodStart: monthStart(offset),
            periodEnd: monthEnd(offset),
            issueDate: monthStart(offset),
            dueDate: monthStart(offset),
            amount: l0.rentAmount,
            lateFeeAmount: 0,
            totalAmount: l0.rentAmount,
            paidAmount: l0.rentAmount,
            balance: 0,
            status: InvoiceStatus.PAID,
            type: InvoiceType.RENT,
            lines: {
              create: {
                description: 'Monthly rent',
                amount: l0.rentAmount,
                type: InvoiceLineType.RENT,
              },
            },
          },
        });
        await tx.payment.create({
          data: {
            invoiceId: inv.id,
            tenantId: l0.tenantId,
            amount: l0.rentAmount,
            method: PaymentMethod.BANK_TRANSFER,
            reference: `DEMO-TXN-${inv.invoiceNumber}`,
            paidAt: monthStart(offset),
            receiptNumber: nextRcp(),
            recordedById: adminId,
            status: PaymentStatus.COMPLETED,
          },
        });
      }

      // Issued invoice for current month (unpaid, upcoming/current)
      await tx.invoice.create({
        data: {
          invoiceNumber: nextInv(),
          leaseId: l0.id,
          periodStart: monthStart(0),
          periodEnd: monthEnd(0),
          issueDate: monthStart(0),
          dueDate: utcDateOffset(10),
          amount: l0.rentAmount,
          lateFeeAmount: 0,
          totalAmount: l0.rentAmount,
          paidAmount: 0,
          balance: l0.rentAmount,
          status: InvoiceStatus.ISSUED,
          type: InvoiceType.RENT,
          lines: {
            create: {
              description: 'Monthly rent',
              amount: l0.rentAmount,
              type: InvoiceLineType.RENT,
            },
          },
        },
      });
    }

    // Lease 1: 1 month ago PARTIALLY_PAID, plus one VOID invoice
    const l1 = activeLeases[1];
    if (l1) {
      const partialPaid = Math.floor(l1.rentAmount / 2);
      const partialInv = await tx.invoice.create({
        data: {
          invoiceNumber: nextInv(),
          leaseId: l1.id,
          periodStart: monthStart(-1),
          periodEnd: monthEnd(-1),
          issueDate: monthStart(-1),
          dueDate: monthStart(-1),
          amount: l1.rentAmount,
          lateFeeAmount: 0,
          totalAmount: l1.rentAmount,
          paidAmount: partialPaid,
          balance: l1.rentAmount - partialPaid,
          status: InvoiceStatus.PARTIALLY_PAID,
          type: InvoiceType.RENT,
          lines: {
            create: {
              description: 'Monthly rent',
              amount: l1.rentAmount,
              type: InvoiceLineType.RENT,
            },
          },
        },
      });
      await tx.payment.create({
        data: {
          invoiceId: partialInv.id,
          tenantId: l1.tenantId,
          amount: partialPaid,
          method: PaymentMethod.CARD,
          reference: `DEMO-PARTIAL-${partialInv.invoiceNumber}`,
          paidAt: utcDateOffset(-15),
          receiptNumber: nextRcp(),
          recordedById: adminId,
          status: PaymentStatus.COMPLETED,
        },
      });

      // One voided invoice
      await tx.invoice.create({
        data: {
          invoiceNumber: nextInv(),
          leaseId: l1.id,
          periodStart: monthStart(-2),
          periodEnd: monthEnd(-2),
          issueDate: monthStart(-2),
          dueDate: monthStart(-2),
          amount: l1.rentAmount,
          lateFeeAmount: 0,
          totalAmount: l1.rentAmount,
          paidAmount: 0,
          balance: 0,
          status: InvoiceStatus.VOID,
          type: InvoiceType.OTHER,
          notes: 'Duplicate adjustment invoice',
          voidedAt: utcDateOffset(-40),
          voidReason: 'Created in error during migration.',
          lines: {
            create: {
              description: 'Adjustment (voided)',
              amount: l1.rentAmount,
              type: InvoiceLineType.ADJUSTMENT,
            },
          },
        },
      });

      // Tenant credit balance from an earlier overpayment
      await tx.tenantCredit.create({
        data: {
          tenantId: l1.tenantId,
          amount: 25000, // $250.00 available credit
          usedAmount: 0,
        },
      });
    }

    // Lease 2: OVERDUE invoice with a $50.00 flat late fee
    const l2 = activeLeases[2];
    if (l2) {
      const lateFee = 5000;
      await tx.invoice.create({
        data: {
          invoiceNumber: nextInv(),
          leaseId: l2.id,
          periodStart: monthStart(-1),
          periodEnd: monthEnd(-1),
          issueDate: monthStart(-1),
          dueDate: utcDateOffset(-25),
          amount: l2.rentAmount,
          lateFeeAmount: lateFee,
          totalAmount: l2.rentAmount + lateFee,
          paidAmount: 0,
          balance: l2.rentAmount + lateFee,
          status: InvoiceStatus.OVERDUE,
          type: InvoiceType.RENT,
          lateFeeAppliedAt: utcDateOffset(-19),
          overdueNoticeSentAt: utcDateOffset(-19),
          lines: {
            create: [
              {
                description: 'Monthly rent',
                amount: l2.rentAmount,
                type: InvoiceLineType.RENT,
              },
              {
                description: 'Late fee (flat)',
                amount: lateFee,
                type: InvoiceLineType.LATE_FEE,
              },
            ],
          },
        },
      });
    }

    // Advance Postgres sequences past the seeded demo numbers so runtime inserts never collide.
    await tx.$executeRawUnsafe(`SELECT setval('invoice_number_seq', ${invSeq}, false)`);
    await tx.$executeRawUnsafe(`SELECT setval('receipt_number_seq', ${rcpSeq}, false)`);
  });

  console.log('Seeded BillingSettings, demo invoices (all statuses), payments, and tenant credit.');
}

async function seedDemoMaintenance(adminId: string): Promise<void> {
  await prisma.maintenanceSettings.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      ownerApprovalThreshold: 50000,
      slaEmergencyHours: 4,
      slaHighHours: 24,
      slaMediumHours: 72,
      slaLowHours: 168,
      unreviewedCompletionDays: 7,
      tenantChargeDueDays: 14,
    },
  });

  const existingWoCount = await prisma.workOrder.count();
  if (existingWoCount > 0) {
    console.log(`Seed skipped: ${existingWoCount} work order(s) already exist.`);
    return;
  }

  const demoPassword = process.env.SEED_DEMO_PASSWORD || 'DemoPass123!Erp';
  const passwordHash = await argon2.hash(demoPassword, { type: argon2.argon2id });

  const ensurePortalVendor = async (spec: {
    email: string;
    name: string;
    companyName: string;
    contactName: string;
    phone: string;
    category: MaintenanceCategory;
    serviceAreas: string[];
    hourlyRate: number;
    notes: string;
  }) => {
    const existing = await prisma.user.findUnique({
      where: { email: spec.email },
      include: { vendorProfile: true },
    });
    if (existing?.vendorProfile) return existing.vendorProfile;
    const user = await prisma.user.create({
      data: {
        email: spec.email,
        passwordHash,
        role: Role.VENDOR,
        status: UserStatus.ACTIVE,
        createdById: adminId,
        vendorProfile: {
          create: {
            name: spec.name,
            companyName: spec.companyName,
            contactName: spec.contactName,
            phone: spec.phone,
            email: spec.email,
            category: spec.category,
            serviceAreas: spec.serviceAreas,
            hourlyRate: spec.hourlyRate,
            isActive: true,
            notes: spec.notes,
          },
        },
      },
      include: { vendorProfile: true },
    });
    return user.vendorProfile!;
  };

  const ensureOfflineVendor = async (spec: {
    name: string;
    companyName: string;
    contactName: string;
    phone: string;
    email: string | null;
    category: MaintenanceCategory;
    serviceAreas: string[];
    hourlyRate: number;
    notes: string;
  }) => {
    const existing = await prisma.vendor.findFirst({ where: { name: spec.name, deletedAt: null } });
    if (existing) return existing;
    return prisma.vendor.create({
      data: {
        ...spec,
        userId: null,
        isActive: true,
      },
    });
  };

  const vPlumb = await ensurePortalVendor({
    email: 'vendor1@realestate-erp.local',
    name: 'FlowRight Plumbing',
    companyName: 'FlowRight Plumbing LLC',
    contactName: 'Sam Rivera',
    phone: '+15550400001',
    category: MaintenanceCategory.PLUMBING,
    serviceAreas: ['Downtown', 'Eastside'],
    hourlyRate: 11000,
    notes: '24/7 emergency leak response.',
  });
  const vElec = await ensurePortalVendor({
    email: 'vendor2@realestate-erp.local',
    name: 'BrightSpark Electric',
    companyName: 'BrightSpark Electrical Inc.',
    contactName: 'Dana Chen',
    phone: '+15550400002',
    category: MaintenanceCategory.ELECTRICAL,
    serviceAreas: ['Downtown', 'Northgate'],
    hourlyRate: 12500,
    notes: 'Licensed commercial & residential electricians.',
  });
  const vHvac = await ensureOfflineVendor({
    name: 'ArcticAir HVAC',
    companyName: 'ArcticAir Heating & Cooling',
    contactName: 'Tom Brooks',
    phone: '+15550400003',
    email: 'dispatch@arcticair.local',
    category: MaintenanceCategory.HVAC,
    serviceAreas: ['Downtown', 'Westside'],
    hourlyRate: 13500,
    notes: 'Phone dispatch preferred; handles rooftop units.',
  });
  const vClean = await ensureOfflineVendor({
    name: 'FreshTurn Cleaning',
    companyName: 'FreshTurn Services',
    contactName: 'Lina Patel',
    phone: '+15550400004',
    email: null,
    category: MaintenanceCategory.CLEANING,
    serviceAreas: ['Eastside', 'Westside'],
    hourlyRate: 6500,
    notes: 'Phone-only contractor for turnover cleanings.',
  });
  const vPaint = await ensureOfflineVendor({
    name: 'CoatPro Painting',
    companyName: 'CoatPro Interiors',
    contactName: 'Marco Diaz',
    phone: '+15550400005',
    email: null,
    category: MaintenanceCategory.PAINTING,
    serviceAreas: ['Downtown', 'Eastside'],
    hourlyRate: 7500,
    notes: 'Phone-only painter.',
  });
  const vGen = await ensureOfflineVendor({
    name: 'HandyAll Repairs',
    companyName: 'HandyAll Maintenance Co.',
    contactName: 'Greg Mills',
    phone: '+15550400006',
    email: 'greg@handyall.local',
    category: MaintenanceCategory.GENERAL,
    serviceAreas: ['All Areas'],
    hourlyRate: 8500,
    notes: 'General handyman and lock repairs.',
  });

  const findUnit = (propertyName: string, unitNumber: string) =>
    prisma.unit.findFirst({
      where: { unitNumber, deletedAt: null, property: { name: propertyName, deletedAt: null } },
    });

  const u101 = await findUnit('Oakwood Residences', '101');
  const u201 = await findUnit('Oakwood Residences', '201');
  const u1A = await findUnit('Maple Court', '1A');
  const u2A = await findUnit('Harborview Lofts', '2A');
  const u3A = await findUnit('Harborview Lofts', '3A');
  const u4A = await findUnit('Harborview Lofts', '4A');

  const managerUser = await prisma.user.findUnique({
    where: { email: 'manager@realestate-erp.local' },
  });
  const managerId = managerUser?.id ?? adminId;

  const tenant1 = await prisma.user.findUnique({
    where: { email: 'tenant1@realestate-erp.local' },
    include: { tenantProfile: true },
  });
  const tenant2 = await prisma.user.findUnique({
    where: { email: 'tenant2@realestate-erp.local' },
    include: { tenantProfile: true },
  });
  const t1Id = tenant1?.tenantProfile?.id ?? null;
  const t2Id = tenant2?.tenantProfile?.id ?? null;

  if (!u101 || !u201 || !u1A || !u2A || !u3A || !u4A) {
    console.log('Seed skipped: required demo units missing for maintenance seed.');
    return;
  }

  const year = new Date().getUTCFullYear();
  let woSeq = 1;
  const nextWo = () => `WO-${year}-${String(woSeq++).padStart(6, '0')}`;

  await prisma.$transaction(async (tx) => {
    // 1. CLOSED - OWNER-borne (plumbing repair on u101) + rated
    const wo1 = await tx.workOrder.create({
      data: {
        workOrderNumber: nextWo(),
        unitId: u101.id,
        propertyId: u101.propertyId,
        tenantId: t1Id,
        createdById: tenant1?.id ?? managerId,
        title: 'Kitchen sink P-trap leak',
        description: 'Steady drip under the kitchen sink cabinet.',
        category: MaintenanceCategory.PLUMBING,
        priority: WorkOrderPriority.HIGH,
        status: WorkOrderStatus.CLOSED,
        vendorId: vPlumb.id,
        assignedAt: utcDateOffset(-58),
        scheduledFor: utcDateOffset(-57),
        startedAt: utcDateOffset(-57),
        completedAt: utcDateOffset(-56),
        closedAt: utcDateOffset(-55),
        estimatedCost: 22000,
        actualCost: 24500,
        costBorneBy: CostBorneBy.OWNER,
        costBorneReason: 'Normal wear on plumbing fixture',
        completionNotes: 'Replaced P-trap and supply washer.',
        events: {
          create: [
            {
              type: WorkOrderEventType.CREATED,
              actorId: tenant1?.id ?? managerId,
              body: 'Work order created.',
            },
            {
              type: WorkOrderEventType.ASSIGNED,
              actorId: managerId,
              body: `Assigned to ${vPlumb.name}.`,
            },
            {
              type: WorkOrderEventType.COMMENT,
              actorId: managerId,
              body: 'Owner notified of repair.',
              isInternal: true,
            },
            {
              type: WorkOrderEventType.COST_RECORDED,
              actorId: managerId,
              body: 'Expense recorded: $245.00 (OWNER).',
            },
          ],
        },
      },
    });
    await tx.expense.create({
      data: {
        propertyId: u101.propertyId,
        unitId: u101.id,
        workOrderId: wo1.id,
        category: MaintenanceCategory.PLUMBING,
        description: 'Kitchen sink P-trap leak',
        amount: 24500,
        expenseDate: utcDateOffset(-56),
        costBorneBy: CostBorneBy.OWNER,
        status: ExpenseStatus.RECORDED,
        recordedById: managerId,
      },
    });
    await tx.vendorRating.create({
      data: {
        workOrderId: wo1.id,
        vendorId: vPlumb.id,
        rating: 5,
        comment: 'Fast response and spotless cleanup.',
        ratedById: tenant1?.id ?? managerId,
      },
    });

    // 2. CLOSED - TENANT-borne (damaged disposal) + matching OTHER invoice
    const wo2 = await tx.workOrder.create({
      data: {
        workOrderNumber: nextWo(),
        unitId: u201.id,
        propertyId: u201.propertyId,
        tenantId: t2Id,
        createdById: tenant2?.id ?? managerId,
        title: 'Jammed garbage disposal',
        description: 'Unit stopped working after metal utensil dropped inside.',
        category: MaintenanceCategory.PLUMBING,
        priority: WorkOrderPriority.MEDIUM,
        status: WorkOrderStatus.CLOSED,
        vendorId: vPlumb.id,
        assignedAt: utcDateOffset(-40),
        startedAt: utcDateOffset(-39),
        completedAt: utcDateOffset(-38),
        closedAt: utcDateOffset(-37),
        estimatedCost: 18000,
        actualCost: 18500,
        costBorneBy: CostBorneBy.TENANT,
        costBorneReason: 'Tenant negligence (foreign object)',
        completionNotes: 'Cleared jam and replaced flange seal.',
      },
    });
    await tx.expense.create({
      data: {
        propertyId: u201.propertyId,
        unitId: u201.id,
        workOrderId: wo2.id,
        category: MaintenanceCategory.PLUMBING,
        description: 'Jammed garbage disposal',
        amount: 18500,
        expenseDate: utcDateOffset(-38),
        costBorneBy: CostBorneBy.TENANT,
        status: ExpenseStatus.RECORDED,
        recordedById: managerId,
      },
    });
    if (t2Id) {
      const t2Lease = await tx.lease.findFirst({
        where: { tenantId: t2Id, status: { in: [LeaseStatus.ACTIVE, LeaseStatus.EXPIRING] } },
      });
      if (t2Lease) {
        const invNumRows = await tx.$queryRaw<Array<{ nextval: bigint }>>`
          SELECT nextval('invoice_number_seq') AS nextval
        `;
        const invNum = `INV-${year}-${(invNumRows[0]?.nextval ?? 100n).toString().padStart(6, '0')}`;
        const maintInv = await tx.invoice.create({
          data: {
            invoiceNumber: invNum,
            leaseId: t2Lease.id,
            workOrderId: wo2.id,
            periodStart: utcDateOffset(-37),
            periodEnd: utcDateOffset(-37),
            issueDate: utcDateOffset(-37),
            dueDate: utcDateOffset(-23),
            amount: 18500,
            lateFeeAmount: 0,
            totalAmount: 18500,
            paidAmount: 0,
            balance: 18500,
            status: InvoiceStatus.ISSUED,
            type: InvoiceType.OTHER,
            lines: {
              create: {
                description: `Maintenance charge (${wo2.workOrderNumber}): ${wo2.title}`,
                amount: 18500,
                type: InvoiceLineType.MAINTENANCE_CHARGE,
              },
            },
          },
        });
        await tx.workOrder.update({
          where: { id: wo2.id },
          data: { tenantChargeInvoiceId: maintInv.id },
        });
      }
    }
    await tx.vendorRating.create({
      data: {
        workOrderId: wo2.id,
        vendorId: vPlumb.id,
        rating: 4,
        comment: 'Good work.',
        ratedById: managerId,
      },
    });

    // 3. COMPLETED - COMPANY-borne (re-keying common lock mistake)
    const wo3 = await tx.workOrder.create({
      data: {
        workOrderNumber: nextWo(),
        unitId: u1A.id,
        propertyId: u1A.propertyId,
        createdById: managerId,
        title: 'Mailbox lock replacement',
        description: 'Replace sticking mailbox cylinder damaged during turnover.',
        category: MaintenanceCategory.GENERAL,
        priority: WorkOrderPriority.LOW,
        status: WorkOrderStatus.COMPLETED,
        vendorId: vGen.id,
        assignedAt: utcDateOffset(-12),
        startedAt: utcDateOffset(-11),
        completedAt: utcDateOffset(-10),
        estimatedCost: 9500,
        actualCost: 9500,
        costBorneBy: CostBorneBy.COMPANY,
        costBorneReason: 'Damaged by management key copy',
        completionNotes: 'Installed new lock cylinder and delivered 2 keys.',
      },
    });
    await tx.expense.create({
      data: {
        propertyId: u1A.propertyId,
        unitId: u1A.id,
        workOrderId: wo3.id,
        category: MaintenanceCategory.GENERAL,
        description: 'Mailbox lock replacement',
        amount: 9500,
        expenseDate: utcDateOffset(-10),
        costBorneBy: CostBorneBy.COMPANY,
        status: ExpenseStatus.RECORDED,
        recordedById: managerId,
      },
    });

    // Recurring PLUMBING issues on u101 (wo1 above + 2 more within 90 days = 3!)
    await tx.workOrder.create({
      data: {
        workOrderNumber: nextWo(),
        unitId: u101.id,
        propertyId: u101.propertyId,
        tenantId: t1Id,
        createdById: tenant1?.id ?? managerId,
        title: 'Bathroom faucet slow drip',
        description: 'Hot water handle drips constantly.',
        category: MaintenanceCategory.PLUMBING,
        priority: WorkOrderPriority.LOW,
        status: WorkOrderStatus.COMPLETED,
        vendorId: vPlumb.id,
        assignedAt: utcDateOffset(-25),
        startedAt: utcDateOffset(-24),
        completedAt: utcDateOffset(-22),
        actualCost: 12000,
        costBorneBy: CostBorneBy.OWNER,
      },
    });
    await tx.workOrder.create({
      data: {
        workOrderNumber: nextWo(),
        unitId: u101.id,
        propertyId: u101.propertyId,
        tenantId: t1Id,
        createdById: tenant1?.id ?? managerId,
        title: 'Running toilet tank',
        description: 'Flapper valve fails to seal intermittently.',
        category: MaintenanceCategory.PLUMBING,
        priority: WorkOrderPriority.MEDIUM,
        status: WorkOrderStatus.OPEN,
      },
    });

    // IN_PROGRESS with unit downtime on u4A (already UNDER_MAINTENANCE in seed)
    await tx.workOrder.create({
      data: {
        workOrderNumber: nextWo(),
        unitId: u4A.id,
        propertyId: u4A.propertyId,
        createdById: managerId,
        title: 'Full interior repaint',
        description: 'Turnover repainting of living room and bedrooms.',
        category: MaintenanceCategory.PAINTING,
        priority: WorkOrderPriority.MEDIUM,
        status: WorkOrderStatus.IN_PROGRESS,
        vendorId: vPaint.id,
        assignedAt: utcDateOffset(-6),
        scheduledFor: utcDateOffset(-4),
        startedAt: utcDateOffset(-3),
        estimatedCost: 145000,
        requiresUnitDowntime: true,
        ownerApprovedAt: utcDateOffset(-5),
        ownerApprovedById: adminId,
      },
    });

    // Quotes demo (one PENDING, one ACCEPTED, one REJECTED)
    const woQuotes = await tx.workOrder.create({
      data: {
        workOrderNumber: nextWo(),
        unitId: u2A.id,
        propertyId: u2A.propertyId,
        createdById: managerId,
        title: 'HVAC compressor replacement',
        description: 'Unit cooling degraded; compressor drawing high amps.',
        category: MaintenanceCategory.HVAC,
        priority: WorkOrderPriority.HIGH,
        status: WorkOrderStatus.ASSIGNED,
        vendorId: vHvac.id,
        assignedAt: utcDateOffset(-2),
        scheduledFor: utcDateOffset(2),
        estimatedCost: 185000,
      },
    });
    await tx.vendorQuote.createMany({
      data: [
        {
          workOrderId: woQuotes.id,
          vendorId: vHvac.id,
          amount: 185000,
          description: 'OEM compressor + recharge + labor.',
          validUntil: utcDateOffset(20),
          status: VendorQuoteStatus.ACCEPTED,
        },
        {
          workOrderId: woQuotes.id,
          vendorId: vGen.id,
          amount: 215000,
          description: 'Third-party HVAC subcontract.',
          validUntil: utcDateOffset(15),
          status: VendorQuoteStatus.REJECTED,
        },
      ],
    });

    // Additional work orders covering remaining statuses & priorities
    const woOpenEmerg = await tx.workOrder.create({
      data: {
        workOrderNumber: nextWo(),
        unitId: u3A.id,
        propertyId: u3A.propertyId,
        createdById: managerId,
        title: 'Main breaker tripping repeatedly',
        description: 'Partial power outage affecting kitchen circuit.',
        category: MaintenanceCategory.ELECTRICAL,
        priority: WorkOrderPriority.EMERGENCY,
        status: WorkOrderStatus.OPEN,
        emergencyConfirmed: true,
      },
    });
    await tx.vendorQuote.create({
      data: {
        workOrderId: woOpenEmerg.id,
        vendorId: vElec.id,
        amount: 42000,
        description: 'Emergency breaker panel diagnostic & replacement.',
        validUntil: utcDateOffset(10),
        status: VendorQuoteStatus.PENDING,
      },
    });

    const extraSpecs: Array<{
      unit: typeof u101;
      title: string;
      category: MaintenanceCategory;
      priority: WorkOrderPriority;
      status: WorkOrderStatus;
      vendorId?: string;
      reason?: string;
    }> = [
      {
        unit: u1A,
        title: 'Hallway light fixture flicker',
        category: MaintenanceCategory.ELECTRICAL,
        priority: WorkOrderPriority.MEDIUM,
        status: WorkOrderStatus.OPEN,
      },
      {
        unit: u2A,
        title: 'Deep clean balcony glass',
        category: MaintenanceCategory.CLEANING,
        priority: WorkOrderPriority.LOW,
        status: WorkOrderStatus.ASSIGNED,
        vendorId: vClean.id,
      },
      {
        unit: u3A,
        title: 'Loose kitchen cabinet hinge',
        category: MaintenanceCategory.CARPENTRY,
        priority: WorkOrderPriority.LOW,
        status: WorkOrderStatus.OPEN,
      },
      {
        unit: u201,
        title: 'Preventative pest treatment',
        category: MaintenanceCategory.PEST_CONTROL,
        priority: WorkOrderPriority.LOW,
        status: WorkOrderStatus.ASSIGNED,
        vendorId: vGen.id,
      },
      {
        unit: u1A,
        title: 'Touch up entryway scuff marks',
        category: MaintenanceCategory.PAINTING,
        priority: WorkOrderPriority.LOW,
        status: WorkOrderStatus.CANCELLED,
        reason: 'Duplicate request',
      },
      {
        unit: u2A,
        title: 'AC filter replacement',
        category: MaintenanceCategory.HVAC,
        priority: WorkOrderPriority.LOW,
        status: WorkOrderStatus.CLOSED,
        vendorId: vHvac.id,
      },
      {
        unit: u3A,
        title: 'Window caulking draft',
        category: MaintenanceCategory.OTHER,
        priority: WorkOrderPriority.MEDIUM,
        status: WorkOrderStatus.IN_PROGRESS,
        vendorId: vGen.id,
      },
    ];

    for (const s of extraSpecs) {
      await tx.workOrder.create({
        data: {
          workOrderNumber: nextWo(),
          unitId: s.unit.id,
          propertyId: s.unit.propertyId,
          createdById: managerId,
          title: s.title,
          description: `${s.title} — seeded demo work order.`,
          category: s.category,
          priority: s.priority,
          status: s.status,
          vendorId: s.vendorId ?? null,
          assignedAt: s.vendorId ? utcDateOffset(-5) : null,
          startedAt:
            s.status === WorkOrderStatus.IN_PROGRESS || s.status === WorkOrderStatus.CLOSED
              ? utcDateOffset(-4)
              : null,
          completedAt: s.status === WorkOrderStatus.CLOSED ? utcDateOffset(-2) : null,
          closedAt: s.status === WorkOrderStatus.CLOSED ? utcDateOffset(-1) : null,
          cancelledAt: s.status === WorkOrderStatus.CANCELLED ? utcDateOffset(-3) : null,
          cancellationReason: s.reason ?? null,
        },
      });
    }

    // Sync cached vendor rating for FlowRight Plumbing (ratings: 5 and 4 -> avg 4.50, count 2)
    await tx.vendor.update({
      where: { id: vPlumb.id },
      data: { averageRating: '4.50', ratingCount: 2 },
    });

    await tx.$executeRawUnsafe(`SELECT setval('work_order_number_seq', ${woSeq}, false)`);
  });

  console.log(
    'Seeded MaintenanceSettings, 6 vendors, 15 work orders, quotes, ratings, and expenses.',
  );
}

async function seedDemoAccounting(adminId: string): Promise<void> {
  const prismaSvc = prisma as unknown as PrismaService;
  const auditSvc = new AuditService(prismaSvc);
  const seqSvc = new NumberSequenceService();
  const cfgSvc = new ConfigService({
    nodeEnv: 'seed',
    app: { timezone: 'UTC', locale: 'en-US', enableManualJobs: true },
  });
  const mailStub = {
    sendOwnerStatementFinalizedEmail: async () => Promise.resolve(true),
  } as unknown as MailService;

  const accSettingsSvc = new AccountingSettingsService(prismaSvc, auditSvc);
  const accountsSvc = new AccountsService(prismaSvc, auditSvc);
  const ledgerSvc = new LedgerService(prismaSvc, auditSvc, seqSvc);
  const postingSvc = new PostingService(prismaSvc, accountsSvc, ledgerSvc, accSettingsSvc);
  const reconSvc = new LedgerReconciliationService(
    prismaSvc,
    accountsSvc,
    postingSvc,
    auditSvc,
    cfgSvc,
  );
  const billingSettingsSvc = new BillingSettingsService(prismaSvc, auditSvc);
  const statementsSvc = new OwnerStatementsService(
    prismaSvc,
    auditSvc,
    seqSvc,
    accountsSvc,
    ledgerSvc,
    accSettingsSvc,
    billingSettingsSvc,
    mailStub,
    cfgSvc,
  );

  await prisma.accountingSettings.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      lateFeeOwnership: LateFeeOwnership.COMPANY,
      statementPeriod: 'MONTHLY',
      autoGenerateDay: 5,
      autoGenerateEnabled: false,
    },
  });

  await accountsSvc.ensureSystemAccounts();

  // Open fiscal periods covering past 6 months through next month
  const now = new Date();
  for (let offset = -6; offset <= 1; offset++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    await prisma.fiscalPeriod.upsert({
      where: { year_month: { year, month } },
      update: {},
      create: { year, month, status: FiscalPeriodStatus.OPEN },
    });
  }

  // Backfill ledger directly using the exact same posting engine + reconciliation service
  const report = await reconSvc.run(now, 'fix');
  console.log(
    `Backfilled Phase 4/5 ledger: balanced=${report.isBalanced}, debits=${report.totalDebits}`,
  );

  // Generate, finalize, and pay demo owner statements for the previous calendar month
  const existingStatements = await prisma.ownerStatement.count();
  if (existingStatements > 0) {
    console.log(`Seed skipped: ${existingStatements} owner statement(s) already exist.`);
    return;
  }

  const prevMonthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  const prevMonthStart = new Date(
    Date.UTC(prevMonthEnd.getUTCFullYear(), prevMonthEnd.getUTCMonth(), 1),
  );
  const fmtDate = (d: Date) => d.toISOString().slice(0, 10);

  const actor = {
    id: adminId,
    email: process.env.SEED_ADMIN_EMAIL || 'admin@realestate-erp.local',
    role: Role.ADMIN,
    status: UserStatus.ACTIVE,
  };

  const drafts = await statementsSvc.generateStatements(
    { periodStart: fmtDate(prevMonthStart), periodEnd: fmtDate(prevMonthEnd) },
    actor,
  );

  for (let i = 0; i < drafts.length; i++) {
    const finalized = await statementsSvc.finalize(drafts[i].id, actor);
    if (i === 0 && finalized.netPayout > 0) {
      await statementsSvc.recordPayout(
        finalized.id,
        {
          amount: finalized.netPayout,
          method: PayoutMethod.BANK_TRANSFER,
          reference: `SEED-PAY-${fmtDate(prevMonthEnd)}`,
          paidAt: fmtDate(now),
        },
        actor,
      );
    }
  }

  console.log('Seeded chart of accounts, fiscal periods, ledger backfill, and owner statements.');
}

async function main(): Promise<void> {
  const adminId = await ensureAdmin();
  await seedDemoData(adminId);
  await seedDemoBilling(adminId);
  await seedDemoMaintenance(adminId);
  await seedDemoAccounting(adminId);
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

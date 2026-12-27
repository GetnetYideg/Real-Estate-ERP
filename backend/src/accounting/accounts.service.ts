import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Account, Prisma } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser, RequestMeta } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { SYSTEM_ACCOUNTS } from './accounts.constants';
import { CreateAccountDto, UpdateAccountDto } from './dto/accounting.dto';

@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async ensureSystemAccounts(tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    for (const acc of SYSTEM_ACCOUNTS) {
      await client.account.upsert({
        where: { code: acc.code },
        update: {},
        create: {
          code: acc.code,
          name: acc.name,
          type: acc.type,
          normalBalance: acc.normalBalance,
          isSystem: true,
          isActive: true,
        },
      });
    }
  }

  async findByCode(code: string, tx?: Prisma.TransactionClient): Promise<Account> {
    const client = tx ?? this.prisma;
    const acc = await client.account.findUnique({ where: { code } });
    if (!acc) {
      throw new NotFoundException(`Account with code ${code} not found. Run system seed.`);
    }
    return acc;
  }

  async findAll(): Promise<Account[]> {
    return this.prisma.account.findMany({
      orderBy: { code: 'asc' },
    });
  }

  async create(
    dto: CreateAccountDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<Account> {
    const existing = await this.prisma.account.findUnique({ where: { code: dto.code } });
    if (existing) {
      throw new ConflictException(`Account code ${dto.code} already exists.`);
    }

    if (dto.parentId) {
      const parent = await this.prisma.account.findUnique({ where: { id: dto.parentId } });
      if (!parent) {
        throw new NotFoundException('Parent account not found.');
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const account = await tx.account.create({
        data: {
          code: dto.code,
          name: dto.name,
          type: dto.type,
          normalBalance: dto.normalBalance,
          parentId: dto.parentId ?? null,
          isSystem: false,
          isActive: true,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.ACCOUNT_CREATED,
          entity: 'Account',
          entityId: account.id,
          after: { code: account.code, name: account.name, type: account.type },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return account;
    });
  }

  async update(
    id: string,
    dto: UpdateAccountDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<Account> {
    const existing = await this.prisma.account.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Account not found.');
    }

    if (existing.isSystem && dto.isActive === false) {
      throw new BadRequestException('System accounts cannot be deactivated.');
    }

    if (dto.parentId) {
      if (dto.parentId === existing.id) {
        throw new BadRequestException('An account cannot be its own parent.');
      }
      const parent = await this.prisma.account.findUnique({ where: { id: dto.parentId } });
      if (!parent) {
        throw new NotFoundException('Parent account not found.');
      }
    }

    const data: Prisma.AccountUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.parentId !== undefined) {
      data.parent = dto.parentId ? { connect: { id: dto.parentId } } : { disconnect: true };
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.account.update({
        where: { id: existing.id },
        data,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.ACCOUNT_UPDATED,
          entity: 'Account',
          entityId: updated.id,
          before: { name: existing.name, isActive: existing.isActive },
          after: { name: updated.name, isActive: updated.isActive },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return updated;
    });
  }
}

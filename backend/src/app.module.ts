import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/config.module';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { InvitationsModule } from './invitations/invitations.module';
import { AuditModule } from './audit/audit.module';

@Module({
  imports: [AppConfigModule, PrismaModule, AuditModule, InvitationsModule, UsersModule, AuthModule],
})
export class AppModule {}

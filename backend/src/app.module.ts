import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/config.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { InvitationsModule } from './invitations/invitations.module';
import { AuditModule } from './audit/audit.module';

@Module({
  imports: [AppConfigModule, AuditModule, InvitationsModule, UsersModule, AuthModule],
})
export class AppModule {}

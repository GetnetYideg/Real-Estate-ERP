import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { CurrentUser, Roles } from '../common';
import { AuthenticatedUser } from '../common/types/auth.types';
import { extractRequestMeta } from '../common/utils/request.util';
import { InviteUserDto } from './dto/invite-user.dto';
import { UsersService } from './users.service';

@ApiTags('Users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post('invite')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Invite a new user (creates PENDING user, profile, and invitation)' })
  @ApiResponse({ status: 201, description: 'User invited successfully' })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({ status: 403, description: 'Forbidden to invite this role' })
  @ApiResponse({ status: 409, description: 'Email already exists' })
  async invite(
    @Body() dto: InviteUserDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.usersService.inviteUser(dto, requester, extractRequestMeta(req));
  }

  @Post(':id/resend-invitation')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Invalidate previous invitation tokens and send a fresh invitation' })
  @ApiResponse({ status: 200, description: 'Invitation resent' })
  @ApiResponse({ status: 403, description: 'Forbidden for target role' })
  @ApiResponse({ status: 404, description: 'User not found' })
  @ApiResponse({ status: 409, description: 'User is not PENDING or EXPIRED' })
  async resendInvitation(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.usersService.resendInvitation(id, requester, extractRequestMeta(req));
  }
}

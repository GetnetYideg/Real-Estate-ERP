import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { AuthenticatedUser, CurrentUser, Roles } from '../common';
import { extractRequestMeta } from '../common/utils/request.util';
import { CreateOwnerDto } from './dto/create-owner.dto';
import { ListOwnersQueryDto } from './dto/list-owners-query.dto';
import { UpdateOwnerDto } from './dto/update-owner.dto';
import { OwnersService } from './owners.service';

@ApiTags('Owners')
@ApiBearerAuth()
@Controller('owners')
export class OwnersController {
  constructor(private readonly ownersService: OwnersService) {}

  @Post()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create an owner profile and send an invitation email in one transaction',
  })
  @ApiResponse({ status: 201, description: 'Owner created and invited' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 409, description: 'Email already exists' })
  async create(
    @Body() dto: CreateOwnerDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.ownersService.create(dto, requester, extractRequestMeta(req));
  }

  @Get()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER)
  @ApiOperation({ summary: 'List owners with pagination and search (OWNER sees only self)' })
  @ApiResponse({ status: 200, description: 'Paginated list of owners' })
  async findAll(@Query() query: ListOwnersQueryDto, @CurrentUser() requester: AuthenticatedUser) {
    return this.ownersService.findAll(query, requester);
  }

  @Get('me/leases')
  @Roles(Role.OWNER)
  @ApiOperation({
    summary: 'List leases on properties owned by the authenticated owner (read-only)',
  })
  @ApiResponse({ status: 200, description: 'Owner property leases' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Owner profile not found' })
  async findMyLeases(@CurrentUser() requester: AuthenticatedUser) {
    return this.ownersService.findMyLeases(requester);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER)
  @ApiOperation({ summary: 'Get owner profile details (OWNER can only view own profile)' })
  @ApiResponse({ status: 200, description: 'Owner details' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Owner not found' })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.ownersService.findOne(id, requester);
  }

  @Patch(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.OWNER)
  @ApiOperation({
    summary: 'Update owner profile (deactivation rejected with 409 if active properties exist)',
  })
  @ApiResponse({ status: 200, description: 'Owner updated' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Owner not found' })
  @ApiResponse({ status: 409, description: 'Owner still has active properties' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOwnerDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.ownersService.update(id, dto, requester, extractRequestMeta(req));
  }
}

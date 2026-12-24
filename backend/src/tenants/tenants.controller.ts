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
import { CreateTenantDto } from './dto/create-tenant.dto';
import { ListTenantsQueryDto } from './dto/list-tenants-query.dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';
import { TenantsService } from './tenants.service';

@ApiTags('Tenants')
@ApiBearerAuth()
@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  @Post()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a tenant profile and send an invitation email in one transaction',
  })
  @ApiResponse({ status: 201, description: 'Tenant created and invited' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 409, description: 'Email already exists' })
  async create(
    @Body() dto: CreateTenantDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.tenantsService.create(dto, requester, extractRequestMeta(req));
  }

  @Get()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.TENANT)
  @ApiOperation({
    summary:
      'List tenants with pagination, search, and screeningStatus filter (TENANT sees only self)',
  })
  @ApiResponse({ status: 200, description: 'Paginated list of tenants' })
  async findAll(@Query() query: ListTenantsQueryDto, @CurrentUser() requester: AuthenticatedUser) {
    return this.tenantsService.findAll(query, requester);
  }

  @Get('me/leases')
  @Roles(Role.TENANT)
  @ApiOperation({ summary: 'List leases belonging to the currently authenticated tenant' })
  @ApiResponse({ status: 200, description: 'Tenant lease list' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Tenant profile not found' })
  async findMyLeases(@CurrentUser() requester: AuthenticatedUser) {
    return this.tenantsService.findMyLeases(requester);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.TENANT)
  @ApiOperation({ summary: 'Get tenant profile details (includes leaseHistory)' })
  @ApiResponse({ status: 200, description: 'Tenant details' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Tenant not found' })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.tenantsService.findOne(id, requester);
  }

  @Patch(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.TENANT)
  @ApiOperation({
    summary: 'Update tenant profile (TENANT may only edit phone and emergencyContact on self)',
  })
  @ApiResponse({ status: 200, description: 'Tenant updated' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Tenant not found' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTenantDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.tenantsService.update(id, dto, requester, extractRequestMeta(req));
  }
}

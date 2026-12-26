import {
  Body,
  Controller,
  Delete,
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
import { CreateVendorDto } from './dto/create-vendor.dto';
import { ListVendorsQueryDto } from './dto/list-vendors-query.dto';
import { InviteVendorDto, UpdateVendorDto } from './dto/update-vendor.dto';
import { VendorsService } from './vendors.service';

@ApiTags('Vendors')
@ApiBearerAuth()
@Controller('vendors')
export class VendorsController {
  constructor(private readonly vendorsService: VendorsService) {}

  @Post()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a vendor profile (optionally inviting them to the portal in one transaction)',
  })
  @ApiResponse({ status: 201, description: 'Vendor created' })
  @ApiResponse({ status: 400, description: 'Missing email when inviteToPortal=true' })
  @ApiResponse({ status: 409, description: 'Email already exists' })
  async create(
    @Body() dto: CreateVendorDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.vendorsService.create(dto, requester, extractRequestMeta(req));
  }

  @Post(':id/invite')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Invite an existing phone-only vendor to the portal' })
  @ApiResponse({ status: 200, description: 'Invitation sent and linked to vendor' })
  @ApiResponse({ status: 400, description: 'Email required' })
  @ApiResponse({ status: 404, description: 'Vendor not found' })
  @ApiResponse({ status: 409, description: 'Vendor already has login or email exists' })
  async invite(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InviteVendorDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.vendorsService.inviteToPortal(id, dto, requester, extractRequestMeta(req));
  }

  @Get()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT)
  @ApiOperation({ summary: 'List vendors with search, filters, sorting, and pagination' })
  @ApiResponse({ status: 200, description: 'Paginated vendor list' })
  async findAll(@Query() query: ListVendorsQueryDto) {
    return this.vendorsService.findAll(query);
  }

  @Get(':id/performance')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT)
  @ApiOperation({ summary: 'Get vendor performance metrics and jobs breakdown' })
  @ApiResponse({ status: 200, description: 'Vendor performance metrics' })
  @ApiResponse({ status: 404, description: 'Vendor not found' })
  async performance(@Param('id', ParseUUIDPipe) id: string) {
    return this.vendorsService.getPerformance(id);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.VENDOR)
  @ApiOperation({ summary: 'Get vendor profile (VENDOR restricted to own profile)' })
  @ApiResponse({ status: 200, description: 'Vendor profile' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Vendor not found' })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.vendorsService.findOne(id, requester);
  }

  @Patch(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.VENDOR)
  @ApiOperation({ summary: 'Update vendor profile (VENDOR restricted to own contact fields)' })
  @ApiResponse({ status: 200, description: 'Vendor updated' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Vendor not found' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVendorDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.vendorsService.update(id, dto, requester, extractRequestMeta(req));
  }

  @Delete(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Soft-delete a vendor (409 if open work orders exist)' })
  @ApiResponse({ status: 200, description: 'Vendor deleted' })
  @ApiResponse({ status: 404, description: 'Vendor not found' })
  @ApiResponse({ status: 409, description: 'Vendor has open work orders' })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.vendorsService.softDelete(id, requester, extractRequestMeta(req));
  }
}

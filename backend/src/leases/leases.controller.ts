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
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request, Response } from 'express';
import { Readable } from 'stream';
import { AuthenticatedUser, CurrentUser, Roles } from '../common';
import { extractRequestMeta } from '../common/utils/request.util';
import { CreateLeaseDto } from './dto/create-lease.dto';
import { ListLeasesQueryDto } from './dto/list-leases-query.dto';
import { RenewLeaseDto } from './dto/renew-lease.dto';
import { RunLeaseJobDto } from './dto/run-lease-job.dto';
import { TerminateLeaseDto } from './dto/terminate-lease.dto';
import { UpdateLeaseDto } from './dto/update-lease.dto';
import { LeaseLifecycleService } from './lease-lifecycle.service';
import { LeasePdfService } from './lease-pdf.service';
import { LeasesService } from './leases.service';

@ApiTags('Leases')
@ApiBearerAuth()
@Controller('leases')
export class LeasesController {
  constructor(
    private readonly leasesService: LeasesService,
    private readonly leaseLifecycleService: LeaseLifecycleService,
    private readonly leasePdfService: LeasePdfService,
  ) {}

  @Post('jobs/run')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Manually trigger daily lease lifecycle job (ADMIN only; disabled in production)',
  })
  @ApiResponse({ status: 200, description: 'Lifecycle job summary' })
  @ApiResponse({ status: 403, description: 'Forbidden or disabled in production' })
  async runLifecycleJob(@Body() dto: RunLeaseJobDto) {
    return this.leaseLifecycleService.runManual(dto.date);
  }

  @Post()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a DRAFT lease',
    description:
      'Allowed transitions: DRAFT -> ACTIVE (activate), ACTIVE -> EXPIRING (daily job), ACTIVE/EXPIRING -> TERMINATED (terminate), ACTIVE/EXPIRING -> EXPIRED (daily job). EXPIRED and TERMINATED are final.',
  })
  @ApiResponse({ status: 201, description: 'Draft lease created' })
  @ApiResponse({
    status: 400,
    description: 'Invalid dates, term < 1 month, or unit UNDER_MAINTENANCE',
  })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Unit or tenant not found' })
  async create(
    @Body() dto: CreateLeaseDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.leasesService.create(dto, requester, extractRequestMeta(req));
  }

  @Get()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER, Role.TENANT)
  @ApiOperation({
    summary: 'List leases with pagination, filters, and sorting (scoped by role/ownership)',
  })
  @ApiResponse({ status: 200, description: 'Paginated list of leases' })
  async findAll(@Query() query: ListLeasesQueryDto, @CurrentUser() requester: AuthenticatedUser) {
    return this.leasesService.findAll(query, requester);
  }

  @Get(':id/pdf')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER, Role.TENANT)
  @ApiOperation({ summary: 'Generate and stream the lease agreement PDF (ownership-checked)' })
  @ApiResponse({ status: 200, description: 'PDF stream (application/pdf)' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Lease not found' })
  async downloadPdf(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Res() res: Response,
  ): Promise<void> {
    const lease = await this.leasesService.findOne(id, requester);
    const pdfBuffer = await this.leasePdfService.generate(lease);
    const safeId = lease.id.slice(0, 8);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="lease-${safeId}.pdf"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(pdfBuffer.length));
    Readable.from(pdfBuffer).pipe(res);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER, Role.TENANT)
  @ApiOperation({ summary: 'Get lease details (includes unit, property, tenant, deposit)' })
  @ApiResponse({ status: 200, description: 'Lease details' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Lease not found' })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.leasesService.findOne(id, requester);
  }

  @Patch(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @ApiOperation({
    summary:
      'Update a lease (DRAFT: all fields; ACTIVE/EXPIRING: terms only; EXPIRED/TERMINATED: rejected)',
  })
  @ApiResponse({ status: 200, description: 'Lease updated' })
  @ApiResponse({ status: 400, description: 'Restricted field modification on active lease' })
  @ApiResponse({ status: 404, description: 'Lease not found' })
  @ApiResponse({ status: 409, description: 'Lease is in a final state' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLeaseDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.leasesService.update(id, dto, requester, extractRequestMeta(req));
  }

  @Delete(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hard-delete a DRAFT lease (audit snapshot retained)' })
  @ApiResponse({ status: 200, description: 'Draft lease deleted' })
  @ApiResponse({ status: 404, description: 'Lease not found' })
  @ApiResponse({ status: 409, description: 'Only DRAFT leases can be deleted' })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.leasesService.remove(id, requester, extractRequestMeta(req));
  }

  @Post(':id/activate')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Activate a DRAFT lease (sets unit OCCUPIED, creates/carries deposit, emails tenant)',
  })
  @ApiResponse({ status: 200, description: 'Lease activated' })
  @ApiResponse({
    status: 400,
    description: 'Start date too far in future or unit UNDER_MAINTENANCE',
  })
  @ApiResponse({ status: 404, description: 'Lease not found' })
  @ApiResponse({
    status: 409,
    description: 'Invalid transition or overlapping active/expiring lease',
  })
  async activate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.leasesService.activate(id, requester, extractRequestMeta(req));
  }

  @Post(':id/renew')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a renewal DRAFT starting the day after the old lease endDate (max 1 pending)',
  })
  @ApiResponse({ status: 201, description: 'Renewal DRAFT created' })
  @ApiResponse({ status: 400, description: 'Invalid newEndDate or term < 1 month' })
  @ApiResponse({ status: 404, description: 'Lease not found' })
  @ApiResponse({
    status: 409,
    description: 'Lease not ACTIVE/EXPIRING or pending renewal already exists',
  })
  async renew(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RenewLeaseDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.leasesService.renew(id, dto, requester, extractRequestMeta(req));
  }

  @Post(':id/terminate')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Terminate an ACTIVE/EXPIRING lease, settle deposit, vacate unit if unoccupied, and cancel pending renewals',
  })
  @ApiResponse({ status: 200, description: 'Lease terminated' })
  @ApiResponse({ status: 400, description: 'Invalid terminationDate or deductions exceed deposit' })
  @ApiResponse({ status: 404, description: 'Lease not found' })
  @ApiResponse({ status: 409, description: 'Lease cannot be terminated from its current state' })
  async terminate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TerminateLeaseDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.leasesService.terminate(id, dto, requester, extractRequestMeta(req));
  }
}

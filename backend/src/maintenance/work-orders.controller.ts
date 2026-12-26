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
import { CreateWorkOrderDto } from './dto/create-work-order.dto';
import { ListWorkOrdersQueryDto } from './dto/list-work-orders-query.dto';
import {
  AddWorkOrderCommentDto,
  AdjustWorkOrderCostDto,
  AssignWorkOrderDto,
  CompleteWorkOrderDto,
  CreateVendorQuoteDto,
  RateWorkOrderDto,
  UpdateWorkOrderStatusDto,
} from './dto/work-order-actions.dto';
import { WorkOrdersService } from './work-orders.service';

@ApiTags('Work Orders')
@ApiBearerAuth()
@Controller('work-orders')
export class WorkOrdersController {
  constructor(private readonly workOrdersService: WorkOrdersService) {}

  @Post()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.TENANT)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a work order (TENANT derived from active lease; staff specifies unitId)',
    description:
      'Allowed transitions: OPEN->ASSIGNED/CANCELLED; ASSIGNED->OPEN/IN_PROGRESS/CANCELLED; IN_PROGRESS->COMPLETED/CANCELLED; COMPLETED->CLOSED/IN_PROGRESS; CLOSED and CANCELLED are final.',
  })
  @ApiResponse({ status: 201, description: 'Work order created' })
  @ApiResponse({ status: 400, description: 'Invalid input or tenant has no active lease' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  async create(
    @Body() dto: CreateWorkOrderDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.workOrdersService.create(dto, requester, extractRequestMeta(req));
  }

  @Get()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER, Role.TENANT, Role.VENDOR)
  @ApiOperation({ summary: 'List work orders (automatically scoped by authenticated role)' })
  @ApiResponse({ status: 200, description: 'Paginated work orders' })
  async findAll(
    @Query() query: ListWorkOrdersQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.workOrdersService.findAll(query, requester);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER, Role.TENANT, Role.VENDOR)
  @ApiOperation({ summary: 'Get work order details with role-filtered timeline & fields' })
  @ApiResponse({ status: 200, description: 'Work order detail' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Work order not found' })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.workOrdersService.findOne(id, requester);
  }

  @Patch(':id/assign')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @ApiOperation({
    summary: 'Assign an active vendor (or pass vendorId=null to unassign back to OPEN)',
  })
  @ApiResponse({ status: 200, description: 'Work order updated with optional warnings' })
  @ApiResponse({ status: 400, description: 'Inactive vendor or invalid payload' })
  @ApiResponse({ status: 409, description: 'Invalid work order state' })
  async assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignWorkOrderDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.workOrdersService.assign(id, dto, requester, extractRequestMeta(req));
  }

  @Post(':id/quotes')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.VENDOR)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Submit a vendor quote for a work order' })
  @ApiResponse({ status: 201, description: 'Quote created' })
  async addQuote(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateVendorQuoteDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.workOrdersService.addQuote(id, dto, requester, extractRequestMeta(req));
  }

  @Post(':id/quotes/:quoteId/accept')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Accept a vendor quote (rejects competing PENDING quotes and sets estimatedCost)',
  })
  @ApiResponse({ status: 200, description: 'Quote accepted' })
  @ApiResponse({ status: 409, description: 'Quote expired or not pending' })
  async acceptQuote(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.workOrdersService.acceptQuote(id, quoteId, requester, extractRequestMeta(req));
  }

  @Post(':id/approve')
  @Roles(Role.OWNER, Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve an over-threshold work order (property OWNER or ADMIN)' })
  @ApiResponse({ status: 200, description: 'Work order approved' })
  @ApiResponse({ status: 403, description: 'Forbidden (not owner of property)' })
  async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.workOrdersService.approve(id, requester, extractRequestMeta(req));
  }

  @Patch(':id/status')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.VENDOR)
  @ApiOperation({
    summary: 'Transition work order status (unassign/start/reopen/close/cancel)',
  })
  @ApiResponse({ status: 200, description: 'Status updated with optional warnings' })
  @ApiResponse({ status: 409, description: 'Disallowed transition or missing owner approval' })
  async updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWorkOrderStatusDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.workOrdersService.updateStatus(id, dto, requester, extractRequestMeta(req));
  }

  @Post(':id/comments')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.TENANT, Role.VENDOR)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a timeline comment (internal notes restricted to staff)' })
  @ApiResponse({ status: 201, description: 'Comment recorded' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  async addComment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddWorkOrderCommentDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.workOrdersService.addComment(id, dto, requester, extractRequestMeta(req));
  }

  @Post(':id/complete')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.VENDOR)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Complete an IN_PROGRESS work order (staff posts Expense immediately; VENDOR submits cost for manager review on CLOSE)',
  })
  @ApiResponse({ status: 200, description: 'Work order completed' })
  @ApiResponse({ status: 400, description: 'Missing costBorneBy or invalid state' })
  @ApiResponse({ status: 409, description: 'Not in IN_PROGRESS status' })
  async complete(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteWorkOrderDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.workOrdersService.complete(id, dto, requester, extractRequestMeta(req));
  }

  @Post(':id/adjust-cost')
  @Roles(Role.ADMIN, Role.ACCOUNTANT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Adjust cost after completion (reverses old Expense, creates replacement, updates unpaid tenant charge)',
  })
  @ApiResponse({ status: 200, description: 'Cost adjusted' })
  @ApiResponse({ status: 409, description: 'Invalid status or tenant charge already paid' })
  async adjustCost(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustWorkOrderCostDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.workOrdersService.adjustCost(id, dto, requester, extractRequestMeta(req));
  }

  @Post(':id/rate')
  @Roles(Role.TENANT, Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Rate vendor performance once after COMPLETED/CLOSED' })
  @ApiResponse({ status: 201, description: 'Rating recorded and vendor average updated' })
  @ApiResponse({ status: 409, description: 'Already rated or not yet completed' })
  async rate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RateWorkOrderDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.workOrdersService.rate(id, dto, requester, extractRequestMeta(req));
  }
}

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
import { BulkCreateUnitsDto } from './dto/bulk-create-units.dto';
import { CreateUnitDto } from './dto/create-unit.dto';
import { ListUnitsQueryDto } from './dto/list-units-query.dto';
import { UpdateUnitDto } from './dto/update-unit.dto';
import { UnitsService } from './units.service';

@ApiTags('Units')
@ApiBearerAuth()
@Controller('properties/:propertyId/units')
export class PropertyUnitsController {
  constructor(private readonly unitsService: UnitsService) {}

  @Post()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a unit within a property' })
  @ApiResponse({ status: 201, description: 'Unit created' })
  @ApiResponse({ status: 400, description: 'Invalid input or OCCUPIED status requested' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Property not found' })
  @ApiResponse({ status: 409, description: 'Duplicate unitNumber in this property' })
  async create(
    @Param('propertyId', ParseUUIDPipe) propertyId: string,
    @Body() dto: CreateUnitDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.unitsService.create(propertyId, dto, requester, extractRequestMeta(req));
  }

  @Post('bulk')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Bulk-create up to 100 units in a single all-or-nothing transaction',
  })
  @ApiResponse({ status: 201, description: 'Units created' })
  @ApiResponse({ status: 400, description: 'Invalid input or OCCUPIED status requested' })
  @ApiResponse({ status: 404, description: 'Property not found' })
  @ApiResponse({ status: 409, description: 'Duplicate unit numbers detected' })
  async bulkCreate(
    @Param('propertyId', ParseUUIDPipe) propertyId: string,
    @Body() dto: BulkCreateUnitsDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.unitsService.bulkCreate(propertyId, dto, requester, extractRequestMeta(req));
  }

  @Get()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER)
  @ApiOperation({
    summary: 'List units in a property with status, bedrooms, rent range filters and pagination',
  })
  @ApiResponse({ status: 200, description: 'Paginated list of units' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Property not found' })
  async findAll(
    @Param('propertyId', ParseUUIDPipe) propertyId: string,
    @Query() query: ListUnitsQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.unitsService.findAllByProperty(propertyId, query, requester);
  }
}

@ApiTags('Units')
@ApiBearerAuth()
@Controller('units')
export class UnitsController {
  constructor(private readonly unitsService: UnitsService) {}

  @Get(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER)
  @ApiOperation({ summary: 'Get unit details (OWNER can only view units in own properties)' })
  @ApiResponse({ status: 200, description: 'Unit details' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Unit not found' })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.unitsService.findOne(id, requester);
  }

  @Patch(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @ApiOperation({
    summary:
      'Update a unit (manual status changes allowed only between VACANT and UNDER_MAINTENANCE)',
  })
  @ApiResponse({ status: 200, description: 'Unit updated' })
  @ApiResponse({ status: 400, description: 'Manual change to/from OCCUPIED is rejected' })
  @ApiResponse({ status: 404, description: 'Unit not found' })
  @ApiResponse({ status: 409, description: 'Duplicate unitNumber in property' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUnitDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.unitsService.update(id, dto, requester, extractRequestMeta(req));
  }

  @Delete(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Soft-delete a unit (frees its unitNumber for reuse)' })
  @ApiResponse({ status: 200, description: 'Unit soft-deleted' })
  @ApiResponse({ status: 404, description: 'Unit not found' })
  @ApiResponse({ status: 409, description: 'Cannot delete an OCCUPIED unit' })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.unitsService.softDelete(id, requester, extractRequestMeta(req));
  }
}

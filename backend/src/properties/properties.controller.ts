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
import { CreatePropertyDto } from './dto/create-property.dto';
import { ListPropertiesQueryDto } from './dto/list-properties-query.dto';
import { UpdatePropertyDto } from './dto/update-property.dto';
import { PropertiesService } from './properties.service';

@ApiTags('Properties')
@ApiBearerAuth()
@Controller('properties')
export class PropertiesController {
  constructor(private readonly propertiesService: PropertiesService) {}

  @Post()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a property (ADMIN, PROPERTY_MANAGER)' })
  @ApiResponse({ status: 201, description: 'Property created' })
  @ApiResponse({ status: 400, description: 'Invalid input or management fee out of range' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Owner not found' })
  async create(
    @Body() dto: CreatePropertyDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.propertiesService.create(dto, requester, extractRequestMeta(req));
  }

  @Get()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER)
  @ApiOperation({
    summary: 'List properties with filters, search, sorting, and pagination (OWNER sees own only)',
  })
  @ApiResponse({ status: 200, description: 'Paginated list of properties' })
  async findAll(
    @Query() query: ListPropertiesQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.propertiesService.findAll(query, requester);
  }

  @Get(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER)
  @ApiOperation({ summary: 'Get property details with unit counts by status and occupancy rate' })
  @ApiResponse({ status: 200, description: 'Property details' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Property not found' })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.propertiesService.findOne(id, requester);
  }

  @Patch(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @ApiOperation({ summary: 'Update a property (ADMIN, PROPERTY_MANAGER)' })
  @ApiResponse({ status: 200, description: 'Property updated' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Property not found' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePropertyDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.propertiesService.update(id, dto, requester, extractRequestMeta(req));
  }

  @Delete(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Soft-delete a property (blocked if any unit is OCCUPIED)' })
  @ApiResponse({ status: 200, description: 'Property soft-deleted' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Property not found' })
  @ApiResponse({ status: 409, description: 'Property has OCCUPIED units' })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.propertiesService.softDelete(id, requester, extractRequestMeta(req));
  }
}

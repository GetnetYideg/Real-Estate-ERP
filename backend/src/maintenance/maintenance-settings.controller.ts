import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { AuthenticatedUser, CurrentUser, Roles } from '../common';
import { extractRequestMeta } from '../common/utils/request.util';
import { UpdateMaintenanceSettingsDto } from './dto/update-maintenance-settings.dto';
import { MaintenanceSettingsService } from './maintenance-settings.service';

@ApiTags('Maintenance Settings')
@ApiBearerAuth()
@Controller('maintenance/settings')
export class MaintenanceSettingsController {
  constructor(private readonly settingsService: MaintenanceSettingsService) {}

  @Get()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Get global maintenance SLA and approval settings (ADMIN only)' })
  @ApiResponse({ status: 200, description: 'Current maintenance settings' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  async getSettings() {
    return this.settingsService.getSettings();
  }

  @Patch()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Update global maintenance SLA and approval settings (ADMIN only)' })
  @ApiResponse({ status: 200, description: 'Settings updated' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  async updateSettings(
    @Body() dto: UpdateMaintenanceSettingsDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.settingsService.updateSettings(dto, requester, extractRequestMeta(req));
  }
}

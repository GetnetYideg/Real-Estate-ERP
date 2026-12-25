import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { AuthenticatedUser, CurrentUser, Roles } from '../common';
import { extractRequestMeta } from '../common/utils/request.util';
import { BillingSettingsService } from './billing-settings.service';
import { UpdateBillingSettingsDto } from './dto/update-billing-settings.dto';

@ApiTags('Billing Settings')
@ApiBearerAuth()
@Controller('billing/settings')
export class BillingSettingsController {
  constructor(private readonly billingSettingsService: BillingSettingsService) {}

  @Get()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Get global billing settings (ADMIN only)' })
  @ApiResponse({ status: 200, description: 'Current billing settings' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  async getSettings() {
    return this.billingSettingsService.getSettings();
  }

  @Patch()
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'Update global billing settings (ADMIN only; does not alter existing invoices)',
  })
  @ApiResponse({ status: 200, description: 'Billing settings updated' })
  @ApiResponse({ status: 400, description: 'Invalid fee value or settings' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  async updateSettings(
    @Body() dto: UpdateBillingSettingsDto,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.billingSettingsService.updateSettings(dto, requester, extractRequestMeta(req));
  }
}

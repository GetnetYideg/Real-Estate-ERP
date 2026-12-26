import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { UnitsModule } from '../units/units.module';
import {
  ExpensesController,
  MaintenanceJobsController,
  MaintenanceReportsController,
  OwnersMaintenanceController,
  TenantsMaintenanceController,
  VendorsMaintenanceController,
} from './maintenance-extra.controllers';
import { MaintenanceMonitorService } from './maintenance-monitor.service';
import { MaintenanceReportsService } from './maintenance-reports.service';
import { MaintenanceSettingsController } from './maintenance-settings.controller';
import { MaintenanceSettingsService } from './maintenance-settings.service';
import { WorkOrdersController } from './work-orders.controller';
import { WorkOrdersService } from './work-orders.service';

@Module({
  imports: [BillingModule, UnitsModule],
  controllers: [
    MaintenanceSettingsController,
    MaintenanceJobsController,
    MaintenanceReportsController,
    ExpensesController,
    TenantsMaintenanceController,
    VendorsMaintenanceController,
    OwnersMaintenanceController,
    WorkOrdersController,
  ],
  providers: [
    MaintenanceSettingsService,
    MaintenanceMonitorService,
    MaintenanceReportsService,
    WorkOrdersService,
  ],
  exports: [
    MaintenanceSettingsService,
    MaintenanceMonitorService,
    MaintenanceReportsService,
    WorkOrdersService,
  ],
})
export class MaintenanceModule {}

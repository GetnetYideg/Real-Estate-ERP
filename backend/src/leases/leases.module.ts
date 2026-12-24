import { Module } from '@nestjs/common';
import { UnitsModule } from '../units/units.module';
import { LeaseLifecycleService } from './lease-lifecycle.service';
import { LeasePdfService } from './lease-pdf.service';
import { LeasesController } from './leases.controller';
import { LeasesService } from './leases.service';

@Module({
  imports: [UnitsModule],
  controllers: [LeasesController],
  providers: [LeasesService, LeaseLifecycleService, LeasePdfService],
  exports: [LeasesService, LeaseLifecycleService, LeasePdfService],
})
export class LeasesModule {}

import { Module } from '@nestjs/common';
import { PropertyUnitsController, UnitsController } from './units.controller';
import { UnitsService } from './units.service';

@Module({
  controllers: [PropertyUnitsController, UnitsController],
  providers: [UnitsService],
  exports: [UnitsService],
})
export class UnitsModule {}

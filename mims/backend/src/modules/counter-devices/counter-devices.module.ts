import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { CounterDevicesController } from './counter-devices.controller';
import { CounterDevicesService } from './counter-devices.service';
import { CounterDeviceGuard } from './counter-device.guard';

@Module({
  imports: [DatabaseModule],
  controllers: [CounterDevicesController],
  providers: [CounterDevicesService, CounterDeviceGuard],
  exports: [CounterDevicesService, CounterDeviceGuard],
})
export class CounterDevicesModule {}

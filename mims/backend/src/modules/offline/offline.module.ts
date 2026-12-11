import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { CounterDevicesModule } from '../counter-devices/counter-devices.module';
import { PatientsModule } from '../patients/patients.module';
import { LabOrdersModule } from '../lab-orders/lab-orders.module';
import { OfflineController } from './offline.controller';
import { OfflineSyncService } from './offline-sync.service';

@Module({
  imports: [DatabaseModule, CounterDevicesModule, PatientsModule, LabOrdersModule],
  controllers: [OfflineController],
  providers: [OfflineSyncService],
})
export class OfflineModule {}

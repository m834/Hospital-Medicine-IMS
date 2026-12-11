import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { CounterDevice } from '@prisma/client';
import { CounterDeviceGuard, CurrentCounter } from '../counter-devices/counter-device.guard';
import { OfflineSyncService } from './offline-sync.service';
import { OfflineUploadDto } from './dto/offline-upload.dto';

@Controller('offline')
@UseGuards(CounterDeviceGuard)
@SkipThrottle()
export class OfflineController {
  constructor(private readonly sync: OfflineSyncService) {}

  @Get('reference')
  reference(@CurrentCounter() device: CounterDevice) {
    return this.sync.reference(device);
  }

  @Get('patients')
  patients(@CurrentCounter() device: CounterDevice, @Query('since') since?: string, @Query('afterId') afterId?: string) {
    return this.sync.patientsSince(device, since, afterId);
  }

  @Post('upload')
  @HttpCode(HttpStatus.OK)
  upload(@CurrentCounter() device: CounterDevice, @Body() dto: OfflineUploadDto) {
    return this.sync.upload(device, dto.records, dto.pendingCount);
  }
}

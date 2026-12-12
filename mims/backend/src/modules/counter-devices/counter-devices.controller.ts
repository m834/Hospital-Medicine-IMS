import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import { UserRole, CounterDevice } from '@prisma/client';
import { IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CounterDevicesService, MRN_STOCK_MAX } from './counter-devices.service';
import { CounterDeviceGuard, CurrentCounter } from './counter-device.guard';

class RegisterCounterDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @IsUUID()
  @IsOptional()
  hospitalId?: string;
}

class HeartbeatDto {
  @IsString()
  @IsOptional()
  @MaxLength(40)
  appVersion?: string;

  @IsInt()
  @Min(0)
  @IsOptional()
  pendingCount?: number;

  @IsISO8601()
  @IsOptional()
  deviceTime?: string;
}

class MrnStockDto {
  @IsInt()
  @Min(1)
  @Max(MRN_STOCK_MAX)
  @IsOptional()
  target?: number;
}

@Controller('counter-devices')
export class CounterDevicesController {
  constructor(private readonly devices: CounterDevicesService) {}

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.HOSPITAL_ADMIN)
  register(@Body() dto: RegisterCounterDto, @CurrentUser() user: any) {
    return this.devices.register(dto.name, user, dto.hospitalId);
  }

  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.HOSPITAL_ADMIN)
  list(@Query('hospitalId') hospitalId: string, @CurrentUser() user: any) {
    return this.devices.list(user, hospitalId);
  }

  @Post(':id/revoke')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.HOSPITAL_ADMIN)
  revoke(@Param('id') id: string, @CurrentUser() user: any) {
    return this.devices.revoke(id, user);
  }

  @Post('me/heartbeat')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CounterDeviceGuard)
  heartbeat(@CurrentCounter() device: CounterDevice, @Body() dto: HeartbeatDto) {
    return this.devices.heartbeat(device, dto);
  }

  @Post('me/mrn-codes')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CounterDeviceGuard)
  stockMrnCodes(@CurrentCounter() device: CounterDevice, @Body() dto: MrnStockDto) {
    return this.devices.stockMrnCodes(device, dto.target);
  }
}

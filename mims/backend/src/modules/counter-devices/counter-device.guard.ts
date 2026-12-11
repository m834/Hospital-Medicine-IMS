import { CanActivate, ExecutionContext, Injectable, createParamDecorator } from '@nestjs/common';
import { CounterDevicesService } from './counter-devices.service';

@Injectable()
export class CounterDeviceGuard implements CanActivate {
  constructor(private readonly devices: CounterDevicesService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    req.counterDevice = await this.devices.authenticate(
      req.headers['x-counter-device'],
      req.headers['x-counter-secret'],
    );
    return true;
  }
}

export const CurrentCounter = createParamDecorator(
  (_: unknown, context: ExecutionContext) => context.switchToHttp().getRequest().counterDevice,
);

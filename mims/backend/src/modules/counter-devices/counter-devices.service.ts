import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, CounterDevice } from '@prisma/client';
import { randomBytes, randomInt } from 'crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '@/database/prisma.service';

export const MRN_STOCK_TARGET = 3000;
export const MRN_STOCK_MAX = 5000;
export const MRN_STOCK_STEP = 500;
const ADMIN_ROLES = ['SUPER_ADMIN', 'HOSPITAL_ADMIN'];

type Actor = { id: string; role: string; hospitalId?: string | null };

export interface Heartbeat {
  appVersion?: string;
  pendingCount?: number;
  deviceTime?: string;
}

@Injectable()
export class CounterDevicesService {
  constructor(private readonly prisma: PrismaService) {}

  private hospitalFor(actor: Actor, requested?: string): string {
    if (!ADMIN_ROLES.includes(actor.role)) throw new ForbiddenException('Only an administrator can manage counters');
    if (actor.hospitalId) {
      if (requested && requested !== actor.hospitalId) throw new ForbiddenException('That hospital is not yours');
      return actor.hospitalId;
    }
    if (actor.role !== 'SUPER_ADMIN' || !requested) throw new BadRequestException('Hospital ID is required');
    return requested;
  }

  private async nextCode(tx: Prisma.TransactionClient, hospitalId: string): Promise<string> {
    const taken = await tx.counterDevice.findMany({ where: { hospitalId }, select: { code: true } });
    const used = new Set(taken.map((d) => d.code));
    for (let n = 1; ; n += 1) {
      const code = `C${String(n).padStart(2, '0')}`;
      if (!used.has(code)) return code;
    }
  }

  async register(name: string, actor: Actor, requestedHospitalId?: string) {
    const label = (name || '').trim();
    if (!label) throw new BadRequestException('Counter name is required');
    const hospitalId = this.hospitalFor(actor, requestedHospitalId);
    const secret = randomBytes(24).toString('base64url');
    const secretHash = await argon2.hash(secret);

    const device = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`counter_devices:${hospitalId}`}))`;
      const code = await this.nextCode(tx, hospitalId);
      const created = await tx.counterDevice.create({
        data: { hospitalId, code, name: label, secretHash, registeredById: actor.id },
      });
      await tx.auditLog.create({
        data: {
          userId: actor.id,
          hospitalId,
          action: 'CREATE',
          module: 'Counter Devices',
          entityType: 'CounterDevice',
          entityId: created.id,
          description: `Registered counter ${code} (${label}) for offline work`,
          afterState: { id: created.id, code, name: label },
          timestamp: new Date(),
        },
      });
      return created;
    });

    return { id: device.id, code: device.code, name: device.name, hospitalId, secret };
  }

  async list(actor: Actor, requestedHospitalId?: string) {
    const hospitalId = this.hospitalFor(actor, requestedHospitalId);
    const devices = await this.prisma.counterDevice.findMany({
      where: { hospitalId },
      orderBy: { code: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        appVersion: true,
        lastSeenAt: true,
        lastUploadAt: true,
        pendingCount: true,
        clockSkewSeconds: true,
        revokedAt: true,
        createdAt: true,
        _count: { select: { mrnLeases: { where: { usedAt: null } } } },
      },
    });
    return devices.map(({ _count, ...d }) => ({ ...d, mrnCodesInStock: _count.mrnLeases }));
  }

  async revoke(id: string, actor: Actor) {
    const device = await this.prisma.counterDevice.findUnique({ where: { id } });
    if (!device) throw new NotFoundException('Counter not found');
    this.hospitalFor(actor, device.hospitalId);
    if (device.revokedAt) throw new BadRequestException(`Counter ${device.code} is already revoked`);

    const [, released] = await this.prisma.$transaction([
      this.prisma.counterDevice.update({ where: { id }, data: { revokedAt: new Date() } }),
      this.prisma.mrnLease.deleteMany({ where: { deviceId: id, usedAt: null } }),
      this.prisma.auditLog.create({
        data: {
          userId: actor.id,
          hospitalId: device.hospitalId,
          action: 'UPDATE',
          module: 'Counter Devices',
          entityType: 'CounterDevice',
          entityId: id,
          description: `Revoked counter ${device.code} (${device.name}); it can no longer upload`,
          beforeState: { code: device.code, name: device.name, pendingCount: device.pendingCount },
          timestamp: new Date(),
        },
      }),
    ]);
    return { id, code: device.code, revoked: true, releasedMrnCodes: released.count };
  }

  async authenticate(deviceId?: string, secret?: string): Promise<CounterDevice> {
    if (!deviceId || !secret) throw new UnauthorizedException('Counter credentials missing');
    const device = await this.prisma.counterDevice.findUnique({ where: { id: deviceId } }).catch(() => null);
    if (!device || device.revokedAt) throw new UnauthorizedException('Counter is not registered');
    if (!(await argon2.verify(device.secretHash, secret))) throw new UnauthorizedException('Counter is not registered');
    return device;
  }

  async heartbeat(device: CounterDevice, beat: Heartbeat) {
    const now = new Date();
    const deviceTime = beat.deviceTime ? new Date(beat.deviceTime) : null;
    const skew = deviceTime && !Number.isNaN(deviceTime.getTime())
      ? Math.round((deviceTime.getTime() - now.getTime()) / 1000)
      : null;
    await this.prisma.counterDevice.update({
      where: { id: device.id },
      data: {
        lastSeenAt: now,
        appVersion: beat.appVersion?.slice(0, 40) ?? device.appVersion,
        pendingCount: Number.isInteger(beat.pendingCount) && beat.pendingCount! >= 0 ? beat.pendingCount : device.pendingCount,
        clockSkewSeconds: skew,
      },
    });
    return { serverTime: now.toISOString(), code: device.code, hospitalId: device.hospitalId, clockSkewSeconds: skew };
  }

  async stockMrnCodes(device: CounterDevice, target = MRN_STOCK_TARGET) {
    const want = Math.min(Math.max(Math.floor(target) || MRN_STOCK_TARGET, 1), MRN_STOCK_MAX);

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('mrn_codes'))`;
      const inStock = await tx.mrnLease.count({ where: { deviceId: device.id, usedAt: null } });
      let missing = Math.min(want - inStock, MRN_STOCK_STEP);
      for (let round = 0; missing > 0 && round < 10; round += 1) {
        const candidates = [...new Set(Array.from({ length: missing * 2 }, () => String(randomInt(0, 1_000_000)).padStart(6, '0')))];
        const clashes = await tx.$queryRaw<{ code: string }[]>`
          SELECT c.code FROM unnest(${candidates}::text[]) AS c(code)
          WHERE c.code IN (SELECT right(p.nr_number, 6) FROM patients p)
             OR EXISTS (SELECT 1 FROM mrn_leases l WHERE l.code = c.code)`;
        const taken = new Set(clashes.map((r) => r.code));
        const fresh = candidates.filter((c) => !taken.has(c)).slice(0, missing);
        if (fresh.length > 0) {
          await tx.mrnLease.createMany({
            data: fresh.map((code) => ({ code, hospitalId: device.hospitalId, deviceId: device.id })),
            skipDuplicates: true,
          });
          missing -= fresh.length;
        }
      }
    });

    const codes = await this.prisma.mrnLease.findMany({
      where: { deviceId: device.id, usedAt: null },
      orderBy: { leasedAt: 'asc' },
      select: { code: true },
    });
    return { code: device.code, mrnCodes: codes.map((c) => c.code) };
  }
}

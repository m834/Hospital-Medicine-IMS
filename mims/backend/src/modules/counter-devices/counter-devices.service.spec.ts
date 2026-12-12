import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { Prisma } from '@prisma/client';
import { CounterDevicesService } from './counter-devices.service';

describe('CounterDevicesService', () => {
  const admin = { id: 'admin-1', role: 'HOSPITAL_ADMIN', hospitalId: 'hospital-1' };
  let prisma: any;
  let service: CounterDevicesService;

  beforeEach(() => {
    prisma = {
      counterDevice: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        create: jest.fn(({ data }) => Promise.resolve({ id: 'device-1', ...data })),
        update: jest.fn((args) => Promise.resolve(args)),
      },
      mrnLease: {
        count: jest.fn().mockResolvedValue(0),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn((args) => args),
      },
      auditLog: { create: jest.fn((args) => args) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn((arg) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg))),
    };
    service = new CounterDevicesService(prisma);
  });

  describe('register', () => {
    it('gives the first counter code C01, a one-time secret stored only as a hash, and an audit entry', async () => {
      const result = await service.register('Reception 1', admin);

      expect(result.code).toBe('C01');
      expect(result.secret.length).toBeGreaterThanOrEqual(32);
      const saved = prisma.counterDevice.create.mock.calls[0][0].data;
      expect(saved.secretHash).not.toContain(result.secret);
      await expect(argon2.verify(saved.secretHash, result.secret)).resolves.toBe(true);
      expect(prisma.$executeRaw).toHaveBeenCalled();
      expect(prisma.auditLog.create.mock.calls[0][0].data).toEqual(
        expect.objectContaining({ action: 'CREATE', module: 'Counter Devices', hospitalId: 'hospital-1', userId: 'admin-1' }),
      );
      expect(prisma.auditLog.create.mock.calls[0][0].data.description).toContain('C01');
    });

    it('takes the first free code, reusing none that exist', async () => {
      prisma.counterDevice.findMany.mockResolvedValue([{ code: 'C01' }, { code: 'C02' }, { code: 'C04' }]);

      await expect(service.register('Reception 3', admin)).resolves.toEqual(expect.objectContaining({ code: 'C03' }));
    });

    it('keeps a hospital admin to their own hospital', async () => {
      await expect(service.register('X', admin, 'hospital-2')).rejects.toThrow(ForbiddenException);
    });

    it('needs a hospital for a super admin without one', async () => {
      await expect(service.register('X', { id: 's', role: 'SUPER_ADMIN', hospitalId: null })).rejects.toThrow(BadRequestException);
      await expect(
        service.register('X', { id: 's', role: 'SUPER_ADMIN', hospitalId: null }, 'hospital-9'),
      ).resolves.toEqual(expect.objectContaining({ hospitalId: 'hospital-9' }));
    });

    it('refuses anyone who is not an administrator', async () => {
      await expect(service.register('X', { id: 'u', role: 'REGISTRATION_STAFF', hospitalId: 'hospital-1' })).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('authenticate', () => {
    const device = async (overrides = {}) => ({
      id: 'device-1',
      code: 'C01',
      hospitalId: 'hospital-1',
      secretHash: await argon2.hash('right-secret'),
      revokedAt: null,
      ...overrides,
    });

    it('accepts the right secret', async () => {
      prisma.counterDevice.findUnique.mockResolvedValue(await device());
      await expect(service.authenticate('device-1', 'right-secret')).resolves.toEqual(expect.objectContaining({ code: 'C01' }));
    });

    it('refuses a wrong secret, a revoked counter, an unknown counter and missing headers', async () => {
      prisma.counterDevice.findUnique.mockResolvedValue(await device());
      await expect(service.authenticate('device-1', 'wrong')).rejects.toThrow(UnauthorizedException);

      prisma.counterDevice.findUnique.mockResolvedValue(await device({ revokedAt: new Date() }));
      await expect(service.authenticate('device-1', 'right-secret')).rejects.toThrow(UnauthorizedException);

      prisma.counterDevice.findUnique.mockResolvedValue(null);
      await expect(service.authenticate('device-9', 'right-secret')).rejects.toThrow(UnauthorizedException);

      await expect(service.authenticate(undefined, undefined)).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('revoke', () => {
    it('stops the counter, hands back its unused patient codes and audits it', async () => {
      prisma.counterDevice.findUnique.mockResolvedValue({ id: 'device-1', code: 'C03', name: 'Front', hospitalId: 'hospital-1', revokedAt: null, pendingCount: 4 });
      prisma.mrnLease.deleteMany.mockResolvedValue({ count: 120 });

      const result = await service.revoke('device-1', admin);

      expect(result).toEqual({ id: 'device-1', code: 'C03', revoked: true, releasedMrnCodes: 120 });
      expect(prisma.mrnLease.deleteMany).toHaveBeenCalledWith({ where: { deviceId: 'device-1', usedAt: null } });
      expect(prisma.auditLog.create.mock.calls[0][0].data.description).toContain('Revoked counter C03');
    });

    it('refuses a counter of another hospital', async () => {
      prisma.counterDevice.findUnique.mockResolvedValue({ id: 'device-1', hospitalId: 'hospital-2', revokedAt: null });
      await expect(service.revoke('device-1', admin)).rejects.toThrow(ForbiddenException);
    });
  });

  describe('heartbeat', () => {
    it('records when the counter was seen, its unsent count and how far its clock is off', async () => {
      const ahead = new Date(Date.now() + 90_000).toISOString();
      const result = await service.heartbeat({ id: 'device-1', code: 'C01', hospitalId: 'hospital-1', pendingCount: 0 } as any, {
        appVersion: '1.1.0',
        pendingCount: 7,
        deviceTime: ahead,
      });

      const data = prisma.counterDevice.update.mock.calls[0][0].data;
      expect(data.pendingCount).toBe(7);
      expect(data.appVersion).toBe('1.1.0');
      expect(data.lastSeenAt).toBeInstanceOf(Date);
      expect(Math.abs(data.clockSkewSeconds - 90)).toBeLessThanOrEqual(2);
      expect(result.code).toBe('C01');
    });
  });

  describe('stockMrnCodes', () => {
    const device = { id: 'device-1', code: 'C01', hospitalId: 'hospital-1' } as any;

    it('tops the stock up to the target with 6-digit codes no patient or counter holds', async () => {
      prisma.mrnLease.count.mockResolvedValue(290);
      prisma.$queryRaw.mockImplementation((strings: TemplateStringsArray, ...values: any[]) => {
        const candidates: string[] = Prisma.sql(strings, ...values).values[0] as string[];
        return Promise.resolve([{ code: candidates[0] }]);
      });

      await service.stockMrnCodes(device, 300);

      const created = prisma.mrnLease.createMany.mock.calls[0][0].data;
      expect(created).toHaveLength(10);
      created.forEach((row: any) => {
        expect(row.code).toMatch(/^\d{6}$/);
        expect(row).toEqual(expect.objectContaining({ deviceId: 'device-1', hospitalId: 'hospital-1' }));
      });
      const clash = (Prisma.sql as any)(...prisma.$queryRaw.mock.calls[0]).values[0][0];
      expect(created.map((r: any) => r.code)).not.toContain(clash);
      expect(prisma.$executeRaw).toHaveBeenCalled();
    });

    it('adds at most 500 codes per call, so a big stock fills over a few calls without a long lock', async () => {
      prisma.mrnLease.count.mockResolvedValue(0);
      prisma.$queryRaw.mockResolvedValue([]);

      await service.stockMrnCodes(device, 3000);

      expect(prisma.$queryRaw.mock.calls[0].slice(1)[0]).toHaveLength(1000);
      expect(prisma.mrnLease.createMany.mock.calls[0][0].data).toHaveLength(500);
    });

    it('asks for 3000 by default and never more than 5000', async () => {
      prisma.mrnLease.count.mockResolvedValue(2990);
      prisma.$queryRaw.mockResolvedValue([]);
      await service.stockMrnCodes(device);
      expect(prisma.mrnLease.createMany.mock.calls[0][0].data).toHaveLength(10);

      prisma.mrnLease.createMany.mockClear();
      prisma.mrnLease.count.mockResolvedValue(4995);
      await service.stockMrnCodes(device, 999999);
      expect(prisma.mrnLease.createMany.mock.calls[0][0].data).toHaveLength(5);
    });

    it('draws nothing new when the stock is full', async () => {
      prisma.mrnLease.count.mockResolvedValue(300);
      prisma.mrnLease.findMany.mockResolvedValue([{ code: '000123' }]);

      await expect(service.stockMrnCodes(device, 300)).resolves.toEqual({ code: 'C01', mrnCodes: ['000123'] });
      expect(prisma.mrnLease.createMany).not.toHaveBeenCalled();
    });
  });
});

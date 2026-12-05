import { ForbiddenException } from '@nestjs/common';
import { AuthService } from './auth.service';

describe('AuthService.register', () => {
  const hospitalId = 'hospital-1';
  const created = {
    id: 'new-user',
    email: 'clerk@example.com',
    fullName: 'New Clerk',
    phone: null,
    role: 'RECEPTIONIST',
    hospitalId,
    pharmacyId: null,
    status: 'ACTIVE',
    createdAt: new Date('2026-12-05T00:00:00Z'),
  };

  function setup() {
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue(created) },
      hospital: { findUnique: jest.fn().mockResolvedValue({ id: hospitalId }) },
      pharmacy: { findFirst: jest.fn() },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const jwt = { signAsync: jest.fn(), sign: jest.fn() };
    const service = new AuthService(prisma as any, jwt as any, { get: jest.fn() } as any, {} as any);
    return { service, prisma, jwt };
  }

  const dto = {
    email: created.email,
    password: 'Secret123!',
    fullName: created.fullName,
    role: 'RECEPTIONIST',
    hospitalId,
  } as any;

  it('refuses a SUPER_ADMIN creating a MASTER_ADMIN', async () => {
    const { service, prisma } = setup();
    await expect(
      service.register({ ...dto, role: 'MASTER_ADMIN', hospitalId: undefined }, { id: 'admin', role: 'SUPER_ADMIN' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('returns the new user without tokens and logs who created it', async () => {
    const { service, prisma, jwt } = setup();
    const result = await service.register(dto, { id: 'admin', role: 'SUPER_ADMIN', hospitalId: null });

    expect(result).toEqual({ user: created });
    expect(jwt.signAsync).not.toHaveBeenCalled();
    expect(jwt.sign).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        hospitalId,
        userId: 'admin',
        action: 'CREATE',
        entityType: 'User',
        entityId: 'new-user',
        description: 'Registered user New Clerk (clerk@example.com) as RECEPTIONIST',
      }),
    });
  });
});

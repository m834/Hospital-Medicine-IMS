import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { resolveBackdate } from './backdate.util';
import { localISODate } from './local-day.util';

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localISODate(d);
};

describe('resolveBackdate', () => {
  it('returns null when no date is asked for', () => {
    expect(resolveBackdate(undefined, 'REGISTRATION_STAFF', 'patient registration')).toBeNull();
    expect(resolveBackdate('', 'REGISTRATION_STAFF', 'patient registration')).toBeNull();
  });

  it.each(['REGISTRATION_STAFF_MANAGER', 'HOSPITAL_ADMIN', 'SUPER_ADMIN', 'MASTER_ADMIN'])(
    'puts a past day at the current time of day for %s',
    (role) => {
      const when = resolveBackdate(daysAgo(3), role, 'patient registration')!;
      const now = new Date();

      expect(localISODate(when)).toBe(daysAgo(3));
      expect(when.getHours()).toBe(now.getHours());
    },
  );

  it('treats today as not backdated', () => {
    expect(resolveBackdate(daysAgo(0), 'REGISTRATION_STAFF_MANAGER', 'patient registration')).toBeNull();
  });

  it.each(['REGISTRATION_STAFF', 'RECEPTIONIST', 'DOCTOR', undefined])('refuses %s', (role) => {
    expect(() => resolveBackdate(daysAgo(1), role, 'patient registration')).toThrow(ForbiddenException);
  });

  it('refuses a future day', () => {
    expect(() => resolveBackdate(daysAgo(-1), 'REGISTRATION_STAFF_MANAGER', 'patient registration')).toThrow(
      BadRequestException,
    );
  });

  it('refuses a date that does not exist', () => {
    expect(() => resolveBackdate('2026-02-30', 'REGISTRATION_STAFF_MANAGER', 'patient registration')).toThrow(
      BadRequestException,
    );
  });
});

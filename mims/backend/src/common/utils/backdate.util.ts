import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { localISODate } from './local-day.util';

/**
 * Roles allowed to enter work on a past date — a slip written on paper
 * yesterday and entered today. Every backdate is written to the audit log,
 * which only admins can read. Same list as BACKDATE_ROLES for lab orders.
 */
export const BACKDATE_ROLES = new Set<string>([
  'MASTER_ADMIN',
  'SUPER_ADMIN',
  'HOSPITAL_ADMIN',
  'REGISTRATION_STAFF_MANAGER',
]);

/**
 * The moment a backdated entry is recorded at: the requested day (yyyy-mm-dd,
 * the server's local day) at the current time of day, so entries made one
 * after another keep their order. Returns null when no date was asked for, or
 * the date asked for is today — nothing is backdated then.
 *
 * Refuses a role that may not backdate, an unreadable date, and a future day.
 */
export function resolveBackdate(
  requested: string | undefined | null,
  role: string | undefined,
  what: string,
): Date | null {
  if (!requested) return null;

  if (!role || !BACKDATE_ROLES.has(role)) {
    throw new ForbiddenException(
      `Only a registration manager or an admin may enter a ${what} on a past date`,
    );
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(requested);
  const now = new Date();
  const when = match
    ? new Date(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        now.getHours(),
        now.getMinutes(),
        now.getSeconds(),
        now.getMilliseconds(),
      )
    : new Date(NaN);

  if (Number.isNaN(when.getTime()) || localISODate(when) !== requested.slice(0, 10)) {
    throw new BadRequestException(`The ${what} date must be a valid date`);
  }

  const today = localISODate(now);
  if (localISODate(when) > today) {
    throw new BadRequestException(`A ${what} cannot be entered on a future date`);
  }

  return localISODate(when) === today ? null : when;
}

import { localDateStamp } from '../local-day.util';

const counters = new Map<string, number>();

const draw = (key: string) => {
  const next = (counters.get(key) ?? 0) + 1;
  counters.set(key, next);
  return next;
};

const numbered = (prefix: string, key = prefix) => `${prefix}${String(draw(key)).padStart(4, '0')}`;

export const nextDocumentNumber = jest.fn();

export const nextReceiptNumber = jest.fn(async (_db: unknown, when?: Date) =>
  numbered(`REC-${localDateStamp(when)}-`),
);

export const nextVisitNumber = jest.fn(async (_db: unknown, when?: Date) =>
  numbered(`PV-${localDateStamp(when)}-`),
);

export const nextLabOrderNumber = jest.fn(async (_db: unknown, hospitalId: string, when?: Date) => {
  const prefix = `LAB-${localDateStamp(when)}-`;
  return numbered(prefix, `${hospitalId}:${prefix}`);
});

export const nextTokenNumber = jest.fn(async (_db: unknown, clinicId: string, tokenDate: Date) =>
  draw(`token:${clinicId}:${tokenDate.toISOString().slice(0, 10)}`),
);

export function resetDocumentNumbers() {
  counters.clear();
}

export const OFFLINE_TOKEN_BASE = 1000;
export const offlineTokenNumber = jest.fn((counterCode: string, sequence: number) => Number(counterCode.slice(1)) * 1000 + sequence);

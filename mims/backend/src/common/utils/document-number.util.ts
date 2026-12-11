import { Prisma } from '@prisma/client';
import { localDateStamp } from './local-day.util';

type Db = Prisma.TransactionClient;

const NUMBER_COLUMN = {
  receipts: 'receipt_number',
  visits: 'visit_number',
  lab_orders: 'order_number',
} as const;

type NumberedTable = keyof typeof NUMBER_COLUMN;

const pad = (n: number) => String(n).padStart(4, '0');

export const OFFLINE_TOKEN_BASE = 1000;

export function offlineTokenNumber(counterCode: string, sequence: number): number {
  const counter = Number(/^C(\d+)$/.exec(counterCode)?.[1]);
  if (!Number.isInteger(counter) || counter < 1) throw new Error(`Invalid counter code ${counterCode}`);
  if (!Number.isInteger(sequence) || sequence < 1 || sequence >= OFFLINE_TOKEN_BASE) {
    throw new Error(`Offline token sequence out of range: ${sequence}`);
  }
  return counter * OFFLINE_TOKEN_BASE + sequence;
}

async function lock(db: Db, key: string) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

export async function nextDocumentNumber(
  db: Db,
  table: NumberedTable,
  prefix: string,
  hospitalId?: string,
): Promise<string> {
  const column = Prisma.raw(NUMBER_COLUMN[table]);
  const from = Prisma.raw(table);
  const scope = hospitalId ? Prisma.sql`AND hospital_id = ${hospitalId}` : Prisma.empty;

  await lock(db, `${table}:${hospitalId ?? '*'}:${prefix}`);

  const top = await db.$queryRaw<{ value: string }[]>`
    SELECT ${column} AS value FROM ${from}
    WHERE ${column} LIKE ${`${prefix}%`} ${scope}
    ORDER BY ${column} DESC LIMIT 1`;

  let next = 1;
  if (top.length > 0) {
    const tail = top[0].value.slice(prefix.length);
    if (/^[0-9]+$/.test(tail)) {
      next = Number(tail) + 1;
    } else {
      const digitsFrom = Prisma.raw(String(prefix.length + 1));
      const rows = await db.$queryRaw<{ highest: number | null }[]>`
        SELECT MAX(CAST(substring(${column} FROM ${digitsFrom}) AS INTEGER)) AS highest
        FROM ${from}
        WHERE ${column} LIKE ${`${prefix}%`} ${scope}
          AND substring(${column} FROM ${digitsFrom}) ~ '^[0-9]+$'`;
      next = Number(rows[0]?.highest ?? 0) + 1;
    }
  }

  for (;;) {
    const candidate = `${prefix}${pad(next)}`;
    const taken = await db.$queryRaw<unknown[]>`
      SELECT 1 FROM ${from} WHERE ${column} = ${candidate} ${scope} LIMIT 1`;
    if (taken.length === 0) return candidate;
    next += 1;
  }
}

export function nextReceiptNumber(db: Db, when?: Date): Promise<string> {
  return nextDocumentNumber(db, 'receipts', `REC-${localDateStamp(when)}-`);
}

export function nextVisitNumber(db: Db, when?: Date): Promise<string> {
  return nextDocumentNumber(db, 'visits', `PV-${localDateStamp(when)}-`);
}

export function nextLabOrderNumber(db: Db, hospitalId: string, when?: Date): Promise<string> {
  return nextDocumentNumber(db, 'lab_orders', `LAB-${localDateStamp(when)}-`, hospitalId);
}

export async function nextTokenNumber(db: Db, clinicId: string, tokenDate: Date): Promise<number> {
  await lock(db, `tokens:${clinicId}:${tokenDate.toISOString().slice(0, 10)}`);
  const { _max } = await db.token.aggregate({
    where: { clinicId, tokenDate, tokenNumber: { lt: OFFLINE_TOKEN_BASE } },
    _max: { tokenNumber: true },
  });
  return (_max.tokenNumber ?? 0) + 1;
}

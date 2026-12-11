import { Prisma } from '@prisma/client';
import {
  OFFLINE_TOKEN_BASE,
  offlineTokenNumber,
  nextLabOrderNumber,
  nextReceiptNumber,
  nextTokenNumber,
  nextVisitNumber,
} from './document-number.util';

type Row = { value: string; hospitalId?: string };

function fakeDb(tables: Record<string, Row[]>, highestToken: number | null = null) {
  const locks: string[] = [];
  const read = (strings: TemplateStringsArray, values: unknown[]) => Prisma.sql(strings, ...values);

  const db: any = {
    locks,
    $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      locks.push(read(strings, values).values[0] as string);
      return 1;
    }),
    $queryRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = read(strings, values);
      const text = query.text;
      const params = query.values as string[];
      const table = ['receipts', 'visits', 'lab_orders'].find((t) => text.includes(`FROM ${t}`))!;
      const scoped = text.includes('hospital_id =');
      const hospitalId = scoped ? params[params.length - 1] : undefined;
      const rows = (tables[table] ?? []).filter((r) => !scoped || r.hospitalId === hospitalId);

      if (text.includes('MAX(CAST')) {
        const prefix = params[0].slice(0, -1);
        const numbers = rows
          .filter((r) => r.value.startsWith(prefix) && /^[0-9]+$/.test(r.value.slice(prefix.length)))
          .map((r) => Number(r.value.slice(prefix.length)));
        return [{ highest: numbers.length ? Math.max(...numbers) : null }];
      }
      if (text.includes('ORDER BY')) {
        const prefix = params[0].slice(0, -1);
        const top = rows
          .filter((r) => r.value.startsWith(prefix))
          .map((r) => r.value)
          .sort()
          .reverse();
        return top.slice(0, 1).map((value) => ({ value }));
      }
      return rows.some((r) => r.value === params[0]) ? [{ taken: 1 }] : [];
    }),
    token: {
      aggregate: jest.fn(async () => ({ _max: { tokenNumber: highestToken } })),
    },
  };
  return db;
}

const day = new Date(2026, 11, 5, 10, 30);

describe('document numbers', () => {
  it('starts a day at 0001 and locks on the day prefix', async () => {
    const db = fakeDb({ receipts: [] });

    await expect(nextReceiptNumber(db, day)).resolves.toBe('REC-20261205-0001');
    expect(db.locks).toEqual(['receipts:*:REC-20261205-']);
  });

  it('follows the highest number of the day', async () => {
    const db = fakeDb({
      visits: [
        { value: 'PV-20261205-0001' },
        { value: 'PV-20261205-0002' },
        { value: 'PV-20261205-0003' },
        { value: 'PV-20261204-0090' },
      ],
    });

    await expect(nextVisitNumber(db, day)).resolves.toBe('PV-20261205-0004');
  });

  it('carries on past 9999 instead of reusing 10000', async () => {
    const db = fakeDb({
      receipts: [
        { value: 'REC-20261205-9998' },
        { value: 'REC-20261205-9999' },
        { value: 'REC-20261205-10000' },
        { value: 'REC-20261205-10001' },
      ],
    });

    await expect(nextReceiptNumber(db, day)).resolves.toBe('REC-20261205-10002');
  });

  it('reads the highest number when a non-numeric one sorts on top', async () => {
    const db = fakeDb({
      receipts: [{ value: 'REC-20261205-0005' }, { value: 'REC-20261205-NaN' }],
    });

    await expect(nextReceiptNumber(db, day)).resolves.toBe('REC-20261205-0006');
  });

  it('numbers lab orders per hospital', async () => {
    const db = fakeDb({
      lab_orders: [
        { value: 'LAB-20261205-0007', hospitalId: 'hospital-1' },
        { value: 'LAB-20261205-0020', hospitalId: 'hospital-2' },
      ],
    });

    await expect(nextLabOrderNumber(db, 'hospital-1', day)).resolves.toBe('LAB-20261205-0008');
    expect(db.locks).toEqual(['lab_orders:hospital-1:LAB-20261205-']);
  });

  it('dates a backdated number to its own day', async () => {
    const db = fakeDb({ receipts: [{ value: 'REC-20261205-0004' }] });

    await expect(nextReceiptNumber(db, new Date(2026, 9, 8, 9, 0))).resolves.toBe('REC-20261008-0001');
  });

  it('gives the next token of a clinic day under a lock', async () => {
    const db = fakeDb({}, 4);
    const tokenDate = new Date(Date.UTC(2026, 11, 5));

    await expect(nextTokenNumber(db, 'clinic-1', tokenDate)).resolves.toBe(5);
    expect(db.locks).toEqual(['tokens:clinic-1:2026-12-05']);
    expect(db.token.aggregate).toHaveBeenCalledWith({
      where: { clinicId: 'clinic-1', tokenDate, tokenNumber: { lt: OFFLINE_TOKEN_BASE } },
      _max: { tokenNumber: true },
    });
  });

  it('starts a clinic day at token 1', async () => {
    const db = fakeDb({}, null);

    await expect(nextTokenNumber(db, 'clinic-1', new Date(Date.UTC(2026, 11, 5)))).resolves.toBe(1);
  });

  it('gives each counter its own offline token range', () => {
    expect(offlineTokenNumber('C01', 1)).toBe(1001);
    expect(offlineTokenNumber('C07', 12)).toBe(7012);
    expect(offlineTokenNumber('C20', 999)).toBe(20999);
    expect(() => offlineTokenNumber('C07', 1000)).toThrow();
    expect(() => offlineTokenNumber('X1', 1)).toThrow();
  });
});

/**
 * Lab sample ORDERS for testing the lab revenue report locally.
 *
 * Run scripts/seed-lab-sample-data.ts first (departments, sub-departments and
 * tests). Then, with the backend running on localhost:3001:
 *
 *   npx ts-node scripts/seed-lab-sample-orders.ts            # every hospital
 *   npx ts-node scripts/seed-lab-sample-orders.ts DMC002     # one hospital, by code
 *
 * Per hospital it:
 *   1. upserts four sample staff, one per lab department plus a registration
 *      desk (password Asdf@112), so the report has several "resources" and the
 *      department filter has something to filter on;
 *   2. registers sample patients through the API until there are at least 10;
 *   3. books lab orders through POST /lab-orders/batch, spread over the last
 *      DAYS days (backdated as the super admin), so order numbers, receipts and
 *      audit logs come from the app's own code, not from this script.
 *
 * Orders carry SAMPLE_TAG in their clinical notes. A hospital that already has
 * tagged orders is skipped, so re-running does not double the revenue.
 */

import { PrismaClient, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

const API = process.env.API_URL || 'http://localhost:3001/api/v1';
const SUPER_ADMIN = { email: 'admin@mims.com', password: 'Admin@12345' };
const STAFF_PASSWORD = 'Asdf@112';
const SAMPLE_TAG = '[SAMPLE DATA]';
const DAYS = 14; // today plus the 13 days before it
const MIN_PATIENTS = 10;

const STAFF: { key: string; name: string; role: UserRole; deptCode: string | null }[] = [
  { key: 'pathology', name: 'Pathology Lab Desk', role: UserRole.LAB_TECHNICIAN, deptCode: 'PATH' },
  { key: 'radiology', name: 'Radiology Desk', role: UserRole.RADIOLOGIST, deptCode: 'RAD' },
  { key: 'cardiology', name: 'Cardiology Doctor', role: UserRole.DOCTOR, deptCode: 'CARD' },
  { key: 'registration', name: 'Registration Desk', role: UserRole.REGISTRATION_STAFF, deptCode: null },
];

// Which tests each desk tends to book, by test-code prefix. The registration
// desk books anything, as it does at a real front counter.
const DESK_TESTS: Record<string, string[]> = {
  pathology: ['HAE', 'CHE', 'MIC', 'HIS', 'GEN'],
  radiology: ['XRY', 'USG'],
  cardiology: ['CAR', 'CHE'],
  registration: ['HAE', 'CHE', 'MIC', 'HIS', 'GEN', 'XRY', 'USG', 'CAR'],
};

const PATIENTS = [
  ['Muhammad Ali', 45, 'MALE'], ['Ayesha Khan', 32, 'FEMALE'], ['Bilal Ahmed', 28, 'MALE'],
  ['Fatima Noor', 55, 'FEMALE'], ['Hamza Raza', 19, 'MALE'], ['Sana Iqbal', 38, 'FEMALE'],
  ['Usman Tariq', 62, 'MALE'], ['Zainab Hussain', 24, 'FEMALE'], ['Imran Shah', 50, 'MALE'],
  ['Mariam Javed', 8, 'FEMALE'], ['Kashif Mehmood', 41, 'MALE'], ['Nadia Aslam', 67, 'FEMALE'],
] as const;

// Deterministic randomness, so two runs on empty data produce the same orders.
let seed = 20261127;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
const between = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

async function api<T = any>(method: string, path: string, token: string | null, body?: unknown): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 && attempt < 10) {
      // 100 requests a minute is the API's limit; wait for the window to roll.
      process.stdout.write(' (rate limited, waiting 15s)');
      await new Promise((r) => setTimeout(r, 15_000));
      continue;
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
    const json = text ? JSON.parse(text) : null;
    return (json && typeof json === 'object' && 'data' in json && !Array.isArray(json) ? json.data : json) as T;
  }
}

const localDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function seedHospital(hospital: { id: string; name: string; code: string }, token: string) {
  console.log(`\n=== ${hospital.name} (${hospital.code}) ===`);

  const already = await prisma.labOrder.count({
    where: { hospitalId: hospital.id, clinicalNotes: { contains: SAMPLE_TAG } },
  });
  if (already) {
    console.log(`  skipped: already has ${already} sample orders`);
    return;
  }

  const tests = await prisma.labTest.findMany({
    where: { hospitalId: hospital.id, status: 'ACTIVE' },
    select: { id: true, testCode: true },
  });
  if (!tests.length) throw new Error(`${hospital.code} has no lab tests: run seed-lab-sample-data.ts first`);

  // 1. Staff
  const passwordHash = await argon2.hash(STAFF_PASSWORD);
  const slug = hospital.code.toLowerCase().replace(/[^a-z0-9]/g, '');
  const staff: { id: string; key: string }[] = [];
  for (const s of STAFF) {
    const dept = s.deptCode
      ? await prisma.department.findUnique({ where: { hospitalId_code: { hospitalId: hospital.id, code: s.deptCode } } })
      : null;
    const email = `${s.key}.desk@${slug}.sample`;
    const user = await prisma.user.upsert({
      where: { email },
      update: { departmentId: dept?.id ?? null, status: 'ACTIVE' },
      create: {
        email,
        passwordHash,
        fullName: `${s.name} (${hospital.code})`,
        role: s.role,
        hospitalId: hospital.id,
        departmentId: dept?.id ?? null,
        status: 'ACTIVE',
      },
    });
    staff.push({ id: user.id, key: s.key });
    console.log(`  staff  ${email}  ${s.role}${dept ? `  [${dept.name}]` : ''}`);
  }

  // 2. Patients
  let patients = await prisma.patient.findMany({ where: { hospitalId: hospital.id }, select: { id: true } });
  for (const [fullName, age, gender] of PATIENTS) {
    if (patients.length >= MIN_PATIENTS) break;
    const mobile = `0300${String(between(1000000, 9999999))}`;
    await api('POST', `/patients?hospitalId=${hospital.id}`, token, { fullName, age, gender, mobile, visitType: 'OPD' });
    patients = await prisma.patient.findMany({ where: { hospitalId: hospital.id }, select: { id: true } });
  }
  console.log(`  patients: ${patients.length}`);

  // 3. Orders, oldest day first so order numbers run in date order.
  const testsByPrefix = (prefixes: string[]) => tests.filter((t) => prefixes.some((p) => t.testCode.startsWith(`${p}-`)));
  let orders = 0;
  let lines = 0;
  for (let back = DAYS - 1; back >= 0; back--) {
    const day = new Date();
    day.setDate(day.getDate() - back);
    const perDay = between(3, 7);
    process.stdout.write(`  ${localDay(day)}: ${perDay} orders`);

    for (let i = 0; i < perDay; i++) {
      const desk = pick(staff);
      const pool = testsByPrefix(DESK_TESTS[desk.key]);
      const chosen = new Set<string>();
      const want = Math.min(pool.length, pick([1, 1, 1, 2, 2, 3]));
      while (chosen.size < want) chosen.add(pick(pool).id);

      await api('POST', '/lab-orders/batch', token, {
        hospitalId: hospital.id,
        patientId: pick(patients).id,
        orderedById: desk.id,
        clinicalNotes: `${SAMPLE_TAG} booked by sample seed`,
        ...(back > 0 && { orderedAt: localDay(day) }), // today needs no backdate
        tests: [...chosen].map((labTestId) => ({ labTestId, priority: pick(['ROUTINE', 'ROUTINE', 'ROUTINE', 'URGENT', 'STAT']) })),
      });
      orders++;
      lines += chosen.size;
    }
    process.stdout.write('\n');
  }
  console.log(`  booked ${orders} orders, ${lines} tests`);
}

async function main() {
  const login = await api<any>('POST', '/auth/login', null, SUPER_ADMIN);
  const token = login.accessToken || login.access_token || login.tokens?.accessToken;
  if (!token) throw new Error('Could not log in as the super admin');

  const code = process.argv[2];
  const hospitals = await prisma.hospital.findMany({ where: code ? { code } : {}, orderBy: { code: 'asc' } });
  if (!hospitals.length) throw new Error(`Hospital with code ${code} not found`);
  for (const h of hospitals) await seedHospital(h, token);
}

main()
  .catch((e) => {
    console.error(`\n${e.message ?? e}`);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

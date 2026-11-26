/**
 * Bring back lab orders that were deleted before deleting became soft.
 *
 * Until the soft delete, deleting a lab order removed it and its receipt for
 * good, but first wrote a full copy of both into the audit log (action DELETE,
 * entity LabOrder, beforeState = { order, receipts }). This script rebuilds
 * each such order from that copy as a DELETED order: it shows in the Test List
 * marked deleted, counts in no revenue, and a super admin can Revive it from
 * there, which puts its receipt back.
 *
 *   npx ts-node scripts/recover-deleted-lab-orders.ts            # dry run: lists what it would do
 *   npx ts-node scripts/recover-deleted-lab-orders.ts --apply    # writes
 *
 * In production (compiled build) run the same file with ts-node from the
 * backend folder, or copy it in; it only needs @prisma/client and DATABASE_URL.
 *
 * Safe to re-run: an order whose id already exists is left alone. An order
 * that cannot be rebuilt (its patient, test or ordering user no longer
 * exists) is reported and skipped. An order number taken by another order
 * since gets "-R" appended, so the two can be told apart.
 */

import { PrismaClient, Prisma } from '@prisma/client';

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');

const ORDER_FIELDS = [
  'id', 'hospitalId', 'patientId', 'visitId', 'labTestId', 'orderNumber', 'orderedById',
  'priority', 'clinicalNotes', 'status', 'sampleCollectedAt', 'sampleCollectedById', 'sampleType',
  'sampleNotes', 'resultsEnteredAt', 'resultsEnteredById', 'results', 'resultNotes', 'resultFiles',
  'resultsApprovedAt', 'resultsApprovedById', 'approvalNotes', 'paymentStatus', 'amountPaid',
  'slipPrintCount', 'slipLastPrintedAt', 'version', 'createdAt',
] as const;
const DATE_FIELDS = new Set(['sampleCollectedAt', 'resultsEnteredAt', 'resultsApprovedAt', 'slipLastPrintedAt', 'createdAt']);
const JSON_FIELDS = new Set(['results', 'resultFiles']);
const OPTIONAL_USERS = ['sampleCollectedById', 'resultsEnteredById', 'resultsApprovedById'] as const;

async function userExists(id?: string | null) {
  return !!id && !!(await prisma.user.findUnique({ where: { id }, select: { id: true } }));
}

async function main() {
  console.log(APPLY ? 'APPLY: recovering deleted lab orders' : 'DRY RUN (add --apply to write)');

  const entries = await prisma.auditLog.findMany({
    where: { entityType: 'LabOrder', action: 'DELETE' },
    orderBy: { timestamp: 'asc' },
  });
  const fallbackAdmin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' }, select: { id: true } });

  let recovered = 0;
  let skipped = 0;
  let present = 0;

  for (const entry of entries) {
    const before: any = entry.beforeState;
    const copy = before?.order;
    if (!copy?.id) {
      console.log(`  skip  audit ${entry.id}: no order copy in the audit entry`);
      skipped++;
      continue;
    }

    const label = `${copy.orderNumber} (${copy.labTest?.testName ?? 'test'}, ${copy.patient?.fullName ?? 'patient'})`;

    if (await prisma.labOrder.findUnique({ where: { id: copy.id }, select: { id: true } })) {
      present++; // already back, or deleted softly by the new code
      continue;
    }

    const [patient, labTest, orderedBy, visit] = await Promise.all([
      prisma.patient.findUnique({ where: { id: copy.patientId }, select: { id: true } }),
      prisma.labTest.findUnique({ where: { id: copy.labTestId }, select: { id: true } }),
      userExists(copy.orderedById),
      copy.visitId ? prisma.visit.findUnique({ where: { id: copy.visitId }, select: { id: true } }) : null,
    ]);
    const missing = [!patient && 'patient', !labTest && 'lab test', !orderedBy && 'ordering user'].filter(Boolean);
    if (missing.length) {
      console.log(`  skip  ${label}: ${missing.join(', ')} no longer exists`);
      skipped++;
      continue;
    }

    const data: Record<string, any> = {};
    for (const field of ORDER_FIELDS) {
      const value = copy[field];
      if (value === undefined) continue;
      if (DATE_FIELDS.has(field)) data[field] = value ? new Date(value) : null;
      else if (JSON_FIELDS.has(field)) data[field] = value === null ? Prisma.DbNull : value;
      else data[field] = value;
    }
    if (!visit) data.visitId = null;
    for (const field of OPTIONAL_USERS) {
      if (data[field] && !(await userExists(data[field]))) data[field] = null;
    }

    const numberTaken = await prisma.labOrder.findFirst({
      where: { hospitalId: copy.hospitalId, orderNumber: copy.orderNumber },
      select: { id: true },
    });
    if (numberTaken) data.orderNumber = `${copy.orderNumber}-R`;

    const deletedById = (await userExists(entry.userId)) ? entry.userId : null;
    const receipts = Array.isArray(before.receipts) ? before.receipts : [];
    const amount = receipts.reduce((sum: number, r: any) => sum + Number(r.totalAmount || 0), 0);

    console.log(
      `  ${APPLY ? 'back ' : 'would'} ${label} — deleted ${entry.timestamp.toISOString()}, ` +
        `${receipts.length} receipt(s), amount ${amount}` +
        (numberTaken ? `, number taken: listed as ${data.orderNumber}` : ''),
    );

    if (APPLY) {
      await prisma.$transaction([
        prisma.labOrder.create({
          data: {
            ...(data as Prisma.LabOrderUncheckedCreateInput),
            deletedAt: entry.timestamp,
            deletedById,
            deletedReceipts: receipts,
          },
        }),
        prisma.auditLog.create({
          data: {
            hospitalId: entry.hospitalId,
            userId: deletedById ?? fallbackAdmin?.id ?? entry.userId,
            action: 'RECOVER',
            module: 'Lab Orders',
            entityType: 'LabOrder',
            entityId: copy.id,
            description:
              `Recovered lab order ${data.orderNumber} (${copy.labTest?.testName}) for ` +
              `${copy.patient?.fullName} from the audit copy of its deletion on ` +
              `${entry.timestamp.toISOString()}. Listed as deleted and not counted in revenue ` +
              `until revived.`,
            beforeState: Prisma.JsonNull,
            afterState: { recoveredFromAuditLogId: entry.id, orderNumber: data.orderNumber },
          },
        }),
      ]);
    }
    recovered++;
  }

  console.log(
    `\n${entries.length} deletion(s) in the audit log: ${recovered} ${APPLY ? 'recovered' : 'to recover'}, ` +
      `${present} already present, ${skipped} skipped.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

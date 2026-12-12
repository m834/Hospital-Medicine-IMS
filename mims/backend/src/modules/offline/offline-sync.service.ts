import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { CounterDevice, Prisma, UserRole, VisitType } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { PatientsService } from '../patients/patients.service';
import { LabOrdersService } from '../lab-orders/lab-orders.service';
import { EMERGENCY_REGISTRATION_FEE } from '../visits/visits.service';
import { OfflineLabRecordDto, OfflineRecordDto, OfflineRegistrationRecordDto } from './dto/offline-upload.dto';

export const COUNTER_ROLES: UserRole[] = [
  UserRole.HOSPITAL_ADMIN,
  UserRole.REGISTRATION_STAFF,
  UserRole.REGISTRATION_STAFF_MANAGER,
  UserRole.RECEPTIONIST,
  UserRole.LAB_TECHNICIAN,
];

const MAX_AGE_DAYS = 180;
const MAX_FUTURE_MINUTES = 10;
const PATIENT_PAGE = 2000;

export type UploadResult =
  | { id: string; status: 'saved' | 'already'; numbers: Record<string, unknown>; possibleDuplicates?: unknown[] }
  | { id: string; status: 'rejected'; error: string; retryable?: boolean };

class NotYetOnServer extends BadRequestException {}

@Injectable()
export class OfflineSyncService {
  private readonly logger = new Logger(OfflineSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly patients: PatientsService,
    private readonly labOrders: LabOrdersService,
  ) {}

  async reference(device: CounterDevice) {
    const hospitalId = device.hospitalId;
    const [hospital, clinics, departments, labTests, users] = await Promise.all([
      this.prisma.hospital.findUnique({ where: { id: hospitalId }, select: { id: true, name: true, code: true, address: true, phone: true } }),
      this.prisma.clinic.findMany({
        where: { hospitalId, status: 'ACTIVE' },
        select: {
          id: true,
          name: true,
          opdFee: true,
          departmentId: true,
          department: { select: { name: true } },
          doctor: { select: { id: true, fullName: true } },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.department.findMany({
        where: { hospitalId, status: 'ACTIVE' },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.labTest.findMany({
        where: { hospitalId, status: 'ACTIVE' },
        select: { id: true, testCode: true, testName: true, testCategory: true, price: true, departmentId: true },
        orderBy: { testName: 'asc' },
      }),
      this.prisma.user.findMany({
        where: { hospitalId, status: 'ACTIVE', role: { in: COUNTER_ROLES } },
        select: { id: true, fullName: true, email: true, role: true, passwordHash: true },
      }),
    ]);

    return {
      serverTime: new Date().toISOString(),
      counter: { id: device.id, code: device.code, name: device.name },
      hospital,
      emergencyFee: EMERGENCY_REGISTRATION_FEE,
      clinics: clinics.map((c) => ({
        id: c.id,
        name: c.name,
        opdFee: Number(c.opdFee),
        departmentId: c.departmentId,
        departmentName: c.department?.name ?? null,
        doctorId: c.doctor?.id ?? null,
        doctorName: c.doctor?.fullName ?? null,
      })),
      departments,
      labTests,
      users,
    };
  }

  async patientsSince(device: CounterDevice, since?: string, afterId?: string) {
    const from = since ? new Date(since) : new Date(0);
    if (Number.isNaN(from.getTime())) throw new BadRequestException('since must be a date');
    const rows = await this.prisma.patient.findMany({
      where: {
        hospitalId: device.hospitalId,
        OR: afterId
          ? [{ updatedAt: { gt: from } }, { updatedAt: from, id: { gt: afterId } }]
          : [{ updatedAt: { gte: from } }],
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: PATIENT_PAGE,
      select: {
        id: true,
        nrNumber: true,
        fullName: true,
        cnic: true,
        idType: true,
        guardianType: true,
        gender: true,
        age: true,
        mobile: true,
        registeredAt: true,
        updatedAt: true,
      },
    });
    const last = rows[rows.length - 1];
    return {
      patients: rows,
      next: rows.length === PATIENT_PAGE && last ? { since: last.updatedAt.toISOString(), afterId: last.id } : null,
    };
  }

  async upload(device: CounterDevice, records: OfflineRecordDto[], pendingCount?: number): Promise<UploadResult[]> {
    const results: UploadResult[] = [];
    for (const record of records) {
      try {
        results.push(
          record.type === 'registration'
            ? await this.saveRegistration(device, record as OfflineRegistrationRecordDto)
            : await this.saveLabOrder(device, record as OfflineLabRecordDto),
        );
      } catch (error: any) {
        const message = error?.response?.message ?? error?.message ?? 'Could not save';
        this.logger.warn(`Counter ${device.code} record ${record.id} rejected: ${message}`);
        results.push({
          id: record.id,
          status: 'rejected',
          error: Array.isArray(message) ? message.join('; ') : String(message),
          ...(error instanceof NotYetOnServer && { retryable: true }),
        });
      }
    }

    await this.prisma.counterDevice.update({
      where: { id: device.id },
      data: {
        lastSeenAt: new Date(),
        lastUploadAt: results.some((r) => r.status === 'saved') ? new Date() : device.lastUploadAt,
        ...(Number.isInteger(pendingCount) && pendingCount! >= 0 ? { pendingCount } : {}),
      },
    });
    return results;
  }

  private capturedAt(value: string): Date {
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) throw new BadRequestException('capturedAt must be a date');
    const now = Date.now();
    if (at.getTime() > now + MAX_FUTURE_MINUTES * 60_000) {
      throw new BadRequestException('capturedAt is in the future; check the counter clock');
    }
    if (at.getTime() < now - MAX_AGE_DAYS * 86_400_000) {
      throw new BadRequestException(`capturedAt is more than ${MAX_AGE_DAYS} days old`);
    }
    return at;
  }

  private assertOfflineNumber(device: CounterDevice, value: string | undefined, label: string) {
    if (!value || !value.startsWith(`OFF-${device.code}-`)) {
      throw new BadRequestException(`${label} must start with OFF-${device.code}-`);
    }
  }

  private async counterUser(device: CounterDevice, userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, hospitalId: device.hospitalId, role: { in: COUNTER_ROLES } },
      select: { id: true, fullName: true, role: true, status: true },
    });
    if (!user) throw new BadRequestException('The user who entered this record cannot register at a counter in this hospital');
    return user;
  }

  private async audit(
    device: CounterDevice,
    userId: string,
    entityType: string,
    entityId: string,
    description: string,
    afterState: Prisma.InputJsonValue,
  ) {
    await this.prisma.auditLog.create({
      data: {
        hospitalId: device.hospitalId,
        userId,
        action: 'OFFLINE_SYNC',
        module: 'Offline Counters',
        entityType,
        entityId,
        description,
        afterState,
        userAgent: `counter ${device.code}`,
        timestamp: new Date(),
      },
    });
  }

  private async registrationNumbers(visitId: string, receiptId?: string) {
    const visit = await this.prisma.visit.findUnique({
      where: { id: visitId },
      select: {
        visitNumber: true,
        tokenNumber: true,
        offlineNumber: true,
        patient: { select: { id: true, nrNumber: true, fullName: true } },
        receipts: {
          where: { id: receiptId ?? '' },
          select: { id: true, receiptNumber: true, offlineNumber: true, totalAmount: true },
        },
      },
    });
    return visit;
  }

  private async saveRegistration(device: CounterDevice, record: OfflineRegistrationRecordDto): Promise<UploadResult> {
    const existing = await this.registrationNumbers(record.id, record.receiptId);
    if (existing) return { id: record.id, status: 'already', numbers: this.describeRegistration(existing) };

    const capturedAt = this.capturedAt(record.capturedAt);
    const user = await this.counterUser(device, record.userId);
    this.assertOfflineNumber(device, record.visitOfflineNumber, 'visitOfflineNumber');
    if (record.receiptOfflineNumber) this.assertOfflineNumber(device, record.receiptOfflineNumber, 'receiptOfflineNumber');
    if (record.visitType === VisitType.WARD_INDOOR) {
      throw new BadRequestException('Ward/Indoor admission is online only');
    }

    const { patient, possibleDuplicates } = await this.patients.createOffline(
      {
        fullName: record.fullName,
        gender: record.gender,
        age: record.age,
        mobile: record.mobile,
        cnic: record.cnic,
        idType: record.idType,
        guardianType: record.guardianType,
        visitType: record.visitType,
        clinicId: record.clinicId,
        department: record.departmentId,
      } as any,
      user.id,
      device.hospitalId,
      {
        deviceId: device.id,
        counterCode: device.code,
        capturedAt,
        patientId: record.patientId,
        existingPatientId: record.existingPatientId,
        mrnCode: record.mrnCode,
        visitId: record.id,
        visitOfflineNumber: record.visitOfflineNumber,
        tokenNumber: record.tokenNumber,
        receiptId: record.receiptId,
        receiptOfflineNumber: record.receiptOfflineNumber,
      },
    );

    const saved = await this.registrationNumbers(record.id, record.receiptId);
    const numbers = this.describeRegistration(saved!);
    const receipt = saved?.receipts[0];
    const priceNote =
      receipt && record.amount !== undefined && Number(receipt.totalAmount) !== record.amount
        ? ` Fee printed offline ${record.amount}, charged ${Number(receipt.totalAmount)} from today's price list.`
        : '';
    const duplicateNote = possibleDuplicates.length
      ? ` Possible duplicate of ${possibleDuplicates.map((p) => p.nrNumber).join(', ')} (same CNIC); review, nothing merged.`
      : '';

    await this.audit(
      device,
      user.id,
      'Visit',
      record.id,
      `Counter ${device.code}: offline registration of ${patient.fullName} (${patient.nrNumber}) entered by ${user.fullName} ` +
        `at ${capturedAt.toISOString()}, uploaded ${new Date().toISOString()}. ` +
        `Visit ${numbers.visitNumber} (slip ${record.visitOfflineNumber})` +
        (numbers.tokenNumber ? `, token ${numbers.tokenNumber}` : '') +
        (receipt ? `, receipt ${receipt.receiptNumber} (slip ${receipt.offlineNumber})` : '') +
        '.' + priceNote + duplicateNote,
      { ...numbers, capturedAt: capturedAt.toISOString(), possibleDuplicates } as Prisma.InputJsonValue,
    );

    return { id: record.id, status: 'saved', numbers, possibleDuplicates };
  }

  private describeRegistration(visit: NonNullable<Awaited<ReturnType<OfflineSyncService['registrationNumbers']>>>) {
    return {
      patientId: visit.patient.id,
      mrn: visit.patient.nrNumber,
      visitNumber: visit.visitNumber,
      visitOfflineNumber: visit.offlineNumber,
      tokenNumber: visit.tokenNumber || null,
      receipts: visit.receipts.map((r) => ({ id: r.id, receiptNumber: r.receiptNumber, offlineNumber: r.offlineNumber })),
    };
  }

  private async labNumbers(orderIds: string[], receiptIds: string[]) {
    const [orders, receipts] = await Promise.all([
      this.prisma.labOrder.findMany({
        where: { id: { in: orderIds } },
        select: { id: true, orderNumber: true, offlineNumber: true },
      }),
      this.prisma.receipt.findMany({
        where: { id: { in: receiptIds } },
        select: { id: true, receiptNumber: true, offlineNumber: true, totalAmount: true },
      }),
    ]);
    return { orders, receipts };
  }

  private async saveLabOrder(device: CounterDevice, record: OfflineLabRecordDto): Promise<UploadResult> {
    const orderIds = record.tests.map((t) => t.orderId);
    const receiptIds = record.tests.map((t) => t.receiptId);
    const existing = await this.labNumbers(orderIds, receiptIds);
    if (existing.orders.length === orderIds.length) {
      return { id: record.id, status: 'already', numbers: { orders: existing.orders, receipts: existing.receipts.map(({ totalAmount, ...r }) => r) } };
    }
    if (existing.orders.length > 0) throw new BadRequestException('Some of these lab orders were already saved separately');

    const capturedAt = this.capturedAt(record.capturedAt);
    const user = await this.counterUser(device, record.userId);
    record.tests.forEach((t) => {
      this.assertOfflineNumber(device, t.offlineNumber, 'offlineNumber');
      this.assertOfflineNumber(device, t.receiptOfflineNumber, 'receiptOfflineNumber');
    });

    const patient = await this.prisma.patient.findFirst({
      where: { id: record.patientId, hospitalId: device.hospitalId },
      select: { id: true, nrNumber: true, fullName: true },
    });
    if (!patient) throw new NotYetOnServer('The patient of this lab order is not on the server yet');

    await this.labOrders.createBatch(
      {
        hospitalId: device.hospitalId,
        patientId: patient.id,
        visitId: record.visitId,
        orderedById: user.id,
        clinicalNotes: record.clinicalNotes,
        tests: record.tests.map((t) => ({ labTestId: t.labTestId })),
      } as any,
      { id: user.id, role: user.role },
      {
        deviceId: device.id,
        counterCode: device.code,
        capturedAt,
        orders: record.tests.map((t) => ({
          labTestId: t.labTestId,
          orderId: t.orderId,
          offlineNumber: t.offlineNumber,
          receiptId: t.receiptId,
          receiptOfflineNumber: t.receiptOfflineNumber,
        })),
      },
    );

    const saved = await this.labNumbers(orderIds, receiptIds);
    const priceNotes = record.tests
      .map((t) => {
        const receipt = saved.receipts.find((r) => r.id === t.receiptId);
        return receipt && t.amount !== undefined && Number(receipt.totalAmount) !== t.amount
          ? `${receipt.receiptNumber}: printed offline ${t.amount}, charged ${Number(receipt.totalAmount)}`
          : null;
      })
      .filter(Boolean);
    const numbers = { orders: saved.orders, receipts: saved.receipts.map(({ totalAmount, ...r }) => r) };

    await this.audit(
      device,
      user.id,
      'LabOrder',
      orderIds[0],
      `Counter ${device.code}: offline lab order for ${patient.fullName} (${patient.nrNumber}) entered by ${user.fullName} ` +
        `at ${capturedAt.toISOString()}, uploaded ${new Date().toISOString()}. ` +
        saved.orders.map((o) => `${o.orderNumber} (slip ${o.offlineNumber})`).join(', ') +
        '.' + (priceNotes.length ? ` Price changed: ${priceNotes.join('; ')}.` : ''),
      { ...numbers, capturedAt: capturedAt.toISOString() } as Prisma.InputJsonValue,
    );

    return { id: record.id, status: 'saved', numbers };
  }
}

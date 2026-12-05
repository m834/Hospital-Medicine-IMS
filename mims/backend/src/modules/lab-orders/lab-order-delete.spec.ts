import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { LabOrdersService } from './lab-orders.service';
import { PrismaService } from '@/database/prisma.service';

jest.mock('../../common/utils/document-number.util');
const numbers = jest.requireMock('../../common/utils/document-number.util');

/**
 * A super admin can delete any lab test from the Test List. Deleting is soft:
 * the order stays and works as before, but its receipt is moved onto the order
 * so no revenue counts it. Reviving puts the receipt back. Both are audited.
 */
describe('LabOrdersService deleting and reviving a lab order', () => {
  let service: LabOrdersService;

  const order = {
    id: 'order-1',
    hospitalId: 'hospital-1',
    patientId: 'patient-1',
    labTestId: 'test-1',
    orderedById: 'staff-1',
    orderNumber: 'LAB-20261007-0001',
    status: 'PENDING',
    slipPrintCount: 1,
    createdAt: new Date('2026-10-07T05:00:00.000Z'),
    deletedAt: null as Date | null,
    deletedById: null as string | null,
    deletedReceipts: null as any,
    labTest: { testCode: 'CBC', testName: 'Complete Blood Count', testCategory: 'Haematology', price: 300 },
    patient: { id: 'patient-1', nrNumber: 'MRN-20261007-482913', fullName: 'Ali Khan' },
  };

  const receiptFor = (labOrderId: string, receiptNumber: string) => ({
    id: `receipt-${receiptNumber}`,
    hospitalId: 'hospital-1',
    patientId: 'patient-1',
    visitId: null,
    departmentId: null,
    generatedById: 'staff-1',
    receiptNumber,
    receiptType: 'LAB_TEST',
    amount: '300',
    discount: '0',
    tax: '0',
    totalAmount: '300',
    paidAmount: '0',
    paymentMethod: 'CASH',
    paymentStatus: 'UNPAID',
    paidAt: null,
    createdAt: '2026-10-07T05:00:00.000Z',
    notes: JSON.stringify({ labOrderId, labTestId: 'test-1' }),
  });

  const prisma: any = {
    labOrder: {
      findUnique: jest.fn(),
      update: jest.fn((args) => ({ op: 'markOrder', args })),
    },
    receipt: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      delete: jest.fn((args) => ({ op: 'deleteReceipt', args })),
    },
    visit: { findUnique: jest.fn() },
    department: { findUnique: jest.fn() },
    auditLog: { create: jest.fn((args) => ({ op: 'audit', args })) },
    $transaction: jest.fn(),
  };

  const superAdmin = { id: 'admin-1', role: 'SUPER_ADMIN', hospitalId: null };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma.labOrder.findUnique.mockResolvedValue(order);
    prisma.receipt.findMany.mockResolvedValue([receiptFor('order-1', 'REC-20261007-0001')]);
    prisma.receipt.findUnique.mockResolvedValue(null);
    // An array is the batched form; a function is the interactive form.
    prisma.$transaction.mockImplementation((arg: any) =>
      typeof arg === 'function' ? arg(prisma) : Promise.resolve([]),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [LabOrdersService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get(LabOrdersService);
  });

  describe('delete', () => {
    it('keeps the order, marks it deleted and moves its receipt onto it, with an audit entry', async () => {
      await expect(service.deleteOrder('order-1', superAdmin)).resolves.toEqual({
        id: 'order-1',
        orderNumber: 'LAB-20261007-0001',
        deletedReceipts: ['REC-20261007-0001'],
      });

      const [writes] = prisma.$transaction.mock.calls[0];
      expect(writes.map((w: any) => w.op)).toEqual(['deleteReceipt', 'markOrder', 'audit']);
      expect(prisma.receipt.delete).toHaveBeenCalledWith({ where: { id: 'receipt-REC-20261007-0001' } });

      const mark = prisma.labOrder.update.mock.calls[0][0];
      expect(mark.where).toEqual({ id: 'order-1' });
      expect(mark.data.deletedAt).toBeInstanceOf(Date);
      expect(mark.data.deletedById).toBe('admin-1');
      expect(mark.data.deletedReceipts[0].receiptNumber).toBe('REC-20261007-0001');
    });

    it('records who deleted what, with a full copy of the order and receipt', async () => {
      await service.deleteOrder('order-1', superAdmin);

      const audit = prisma.auditLog.create.mock.calls[0][0].data;
      expect(audit).toEqual(
        expect.objectContaining({
          userId: 'admin-1',
          action: 'DELETE',
          module: 'Lab Orders',
          entityType: 'LabOrder',
          entityId: 'order-1',
        }),
      );
      expect(audit.description).toContain('LAB-20261007-0001');
      expect(audit.description).toContain('Complete Blood Count');
      expect(audit.description).toContain('REC-20261007-0001');
      expect(audit.description).toContain('not counted in revenue');
      expect(audit.beforeState.order.orderNumber).toBe('LAB-20261007-0001');
      expect(audit.beforeState.receipts[0].receiptNumber).toBe('REC-20261007-0001');
    });

    it('spares a receipt that only mentions the order id without belonging to it', async () => {
      prisma.receipt.findMany.mockResolvedValue([
        receiptFor('order-1', 'REC-1'),
        { id: 'receipt-other', receiptNumber: 'REC-2', notes: 'see order-1 in the log' },
        receiptFor('order-10', 'REC-3'),
      ]);

      const result = await service.deleteOrder('order-1', superAdmin);

      expect(result.deletedReceipts).toEqual(['REC-1']);
      expect(prisma.receipt.delete).toHaveBeenCalledTimes(1);
    });

    it('still deletes an order whose receipt cannot be found, and says so', async () => {
      prisma.receipt.findMany.mockResolvedValue([]);

      await service.deleteOrder('order-1', superAdmin);

      expect(prisma.labOrder.update).toHaveBeenCalled();
      expect(prisma.auditLog.create.mock.calls[0][0].data.description).toContain('no receipt found');
    });

    it('refuses an order that is already deleted', async () => {
      prisma.labOrder.findUnique.mockResolvedValue({ ...order, deletedAt: new Date() });

      await expect(service.deleteOrder('order-1', superAdmin)).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each(['HOSPITAL_ADMIN', 'MASTER_ADMIN', 'REGISTRATION_STAFF_MANAGER', 'REGISTRATION_STAFF', 'LAB_TECHNICIAN'])(
      'refuses %s',
      async (role) => {
        await expect(
          service.deleteOrder('order-1', { id: 'user-1', role, hospitalId: 'hospital-1' }),
        ).rejects.toThrow(ForbiddenException);
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('refuses a super admin tied to another hospital', async () => {
      await expect(
        service.deleteOrder('order-1', { ...superAdmin, hospitalId: 'hospital-2' }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects an unknown order', async () => {
      prisma.labOrder.findUnique.mockResolvedValue(null);

      await expect(service.deleteOrder('order-9', superAdmin)).rejects.toThrow(NotFoundException);
    });
  });

  describe('revive', () => {
    const deleted = {
      ...order,
      deletedAt: new Date('2026-10-08T05:00:00.000Z'),
      deletedById: 'admin-1',
      deletedReceipts: [receiptFor('order-1', 'REC-20261007-0001')],
    };

    beforeEach(() => prisma.labOrder.findUnique.mockResolvedValue(deleted));

    it('puts the receipt back as it was, clears the mark and audits it', async () => {
      const result = await service.restoreOrder('order-1', superAdmin);

      expect(result).toEqual(
        expect.objectContaining({ id: 'order-1', receiptNumbers: ['REC-20261007-0001'], renumbered: [] }),
      );

      const receipt = prisma.receipt.create.mock.calls[0][0].data;
      expect(receipt.id).toBe('receipt-REC-20261007-0001');
      expect(receipt.receiptNumber).toBe('REC-20261007-0001');
      expect(Number(receipt.totalAmount)).toBe(300);
      expect(receipt.createdAt).toEqual(new Date('2026-10-07T05:00:00.000Z'));
      expect(receipt.notes).toContain('order-1');

      const mark = prisma.labOrder.update.mock.calls[0][0].data;
      expect(mark.deletedAt).toBeNull();
      expect(mark.deletedById).toBeNull();

      const audit = prisma.auditLog.create.mock.calls[0][0].data;
      expect(audit.action).toBe('RESTORE');
      expect(audit.userId).toBe('admin-1');
      expect(audit.description).toContain('Revived lab order LAB-20261007-0001');
    });

    it('gives the receipt a new number when its old one has been reused', async () => {
      prisma.receipt.findUnique.mockImplementation(({ where }: any) =>
        Promise.resolve(where.receiptNumber ? { id: 'someone-else' } : null),
      );
      numbers.resetDocumentNumbers();

      const result = await service.restoreOrder('order-1', superAdmin);

      expect(numbers.nextReceiptNumber).toHaveBeenCalledWith(prisma, new Date('2026-10-07T05:00:00.000Z'));
      expect(prisma.receipt.create.mock.calls[0][0].data.receiptNumber).toBe('REC-20261007-0001');
      expect(result.renumbered).toHaveLength(1);
    });

    it('refuses an order that is not deleted', async () => {
      prisma.labOrder.findUnique.mockResolvedValue(order);

      await expect(service.restoreOrder('order-1', superAdmin)).rejects.toThrow(BadRequestException);
      expect(prisma.receipt.create).not.toHaveBeenCalled();
    });

    it.each(['HOSPITAL_ADMIN', 'LAB_TECHNICIAN'])('refuses %s', async (role) => {
      await expect(
        service.restoreOrder('order-1', { id: 'user-1', role, hospitalId: 'hospital-1' }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.receipt.create).not.toHaveBeenCalled();
    });
  });

  describe('a deleted order', () => {
    it('can still be worked on like any other order', async () => {
      const deletedOrder = { ...order, deletedAt: new Date() };
      prisma.labOrder.findUnique.mockResolvedValue(deletedOrder);

      await service.cancelOrder('order-1');

      expect(prisma.labOrder.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'order-1' } }),
      );
    });
  });
});

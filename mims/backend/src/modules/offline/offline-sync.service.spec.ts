import { OfflineSyncService } from './offline-sync.service';

describe('OfflineSyncService upload', () => {
  const device: any = { id: 'device-7', code: 'C07', name: 'Front 7', hospitalId: 'hospital-1', lastUploadAt: null };
  const now = new Date();
  const registration = {
    type: 'registration' as const,
    id: '11111111-1111-4111-8111-111111111111',
    capturedAt: new Date(now.getTime() - 3_600_000).toISOString(),
    userId: 'user-1',
    fullName: 'Ali Khan',
    visitType: 'OPD' as any,
    clinicId: 'clinic-1',
    patientId: '22222222-2222-4222-8222-222222222222',
    mrnCode: '482913',
    visitOfflineNumber: 'OFF-C07-0001',
    tokenNumber: 7001,
    receiptId: '33333333-3333-4333-8333-333333333333',
    receiptOfflineNumber: 'OFF-C07-0002',
    amount: 200,
  };
  const savedVisit = {
    visitNumber: 'PV-20261211-0040',
    tokenNumber: 7001,
    offlineNumber: 'OFF-C07-0001',
    patient: { id: registration.patientId, nrNumber: 'MRN-20261211-482913', fullName: 'Ali Khan' },
    receipts: [{ id: registration.receiptId, receiptNumber: 'REC-20261211-0091', offlineNumber: 'OFF-C07-0002', totalAmount: 250 }],
  };

  let prisma: any;
  let patients: any;
  let labOrders: any;
  let service: OfflineSyncService;

  beforeEach(() => {
    prisma = {
      visit: { findUnique: jest.fn().mockResolvedValueOnce(null).mockResolvedValue(savedVisit) },
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'user-1', fullName: 'Sana', role: 'REGISTRATION_STAFF' }) },
      patient: { findFirst: jest.fn() },
      labOrder: { findMany: jest.fn().mockResolvedValue([]) },
      receipt: { findMany: jest.fn().mockResolvedValue([]) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      counterDevice: { update: jest.fn().mockResolvedValue({}) },
    };
    patients = {
      createOffline: jest.fn().mockResolvedValue({ patient: savedVisit.patient, possibleDuplicates: [] }),
    };
    labOrders = { createBatch: jest.fn().mockResolvedValue([]) };
    service = new OfflineSyncService(prisma, patients, labOrders);
  });

  it('saves an offline registration with the counter capture and audits it with both numbers', async () => {
    const [result] = await service.upload(device, [registration as any], 3);

    expect(result).toEqual(
      expect.objectContaining({ status: 'saved', numbers: expect.objectContaining({ visitNumber: 'PV-20261211-0040', mrn: 'MRN-20261211-482913' }) }),
    );
    const [, userId, hospitalId, capture] = patients.createOffline.mock.calls[0];
    expect(userId).toBe('user-1');
    expect(hospitalId).toBe('hospital-1');
    expect(capture).toEqual(
      expect.objectContaining({
        deviceId: 'device-7',
        counterCode: 'C07',
        visitId: registration.id,
        patientId: registration.patientId,
        mrnCode: '482913',
        tokenNumber: 7001,
        receiptId: registration.receiptId,
      }),
    );
    expect(capture.capturedAt).toEqual(new Date(registration.capturedAt));

    const audit = prisma.auditLog.create.mock.calls[0][0].data;
    expect(audit.action).toBe('OFFLINE_SYNC');
    expect(audit.userId).toBe('user-1');
    expect(audit.description).toContain('Counter C07');
    expect(audit.description).toContain('PV-20261211-0040 (slip OFF-C07-0001)');
    expect(audit.description).toContain('printed offline 200, charged 250');
    expect(prisma.counterDevice.update.mock.calls[0][0].data).toEqual(expect.objectContaining({ pendingCount: 3 }));
    expect(prisma.visit.findUnique.mock.calls[0][0].select.receipts.where).toEqual({ id: registration.receiptId });
  });

  it('answers "already" for a record that was saved before, and saves nothing twice', async () => {
    prisma.visit.findUnique = jest.fn().mockResolvedValue(savedVisit);

    const [result] = await service.upload(device, [registration as any]);

    expect(result.status).toBe('already');
    expect(patients.createOffline).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('notes a possible duplicate patient without merging', async () => {
    patients.createOffline.mockResolvedValue({
      patient: savedVisit.patient,
      possibleDuplicates: [{ id: 'p-9', nrNumber: 'MRN-20260801-100200', fullName: 'Ali Khan' }],
    });

    const [result] = await service.upload(device, [registration as any]);

    expect(result).toEqual(expect.objectContaining({ possibleDuplicates: [expect.objectContaining({ id: 'p-9' })] }));
    expect(prisma.auditLog.create.mock.calls[0][0].data.description).toContain('Possible duplicate of MRN-20260801-100200');
  });

  it.each([
    ['a capture time in the future', { capturedAt: new Date(now.getTime() + 3_600_000).toISOString() }, 'future'],
    ['a capture older than 180 days', { capturedAt: new Date(now.getTime() - 200 * 86_400_000).toISOString() }, '180 days'],
    ['an offline number of another counter', { visitOfflineNumber: 'OFF-C08-0001' }, 'OFF-C07-'],
    ['an indoor admission', { visitType: 'WARD_INDOOR' }, 'online only'],
  ])('rejects %s and carries on with the rest', async (_label, change, message) => {
    const second = { ...registration, id: '44444444-4444-4444-8444-444444444444' };
    prisma.visit.findUnique = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue(savedVisit);

    const results = await service.upload(device, [{ ...registration, ...change } as any, second as any]);

    expect(results[0]).toEqual(expect.objectContaining({ status: 'rejected', error: expect.stringContaining(message) }));
    expect(results[1].status).toBe('saved');
  });

  it('rejects a record entered by someone who may not work a counter in this hospital', async () => {
    prisma.user.findFirst.mockResolvedValue(null);

    const [result] = await service.upload(device, [registration as any]);

    expect(result.status).toBe('rejected');
    expect(patients.createOffline).not.toHaveBeenCalled();
  });

  describe('lab orders', () => {
    const lab = {
      type: 'lab_order' as const,
      id: '55555555-5555-4555-8555-555555555555',
      capturedAt: new Date(now.getTime() - 600_000).toISOString(),
      userId: 'user-1',
      patientId: registration.patientId,
      tests: [
        {
          labTestId: 'test-1',
          orderId: '66666666-6666-4666-8666-666666666666',
          offlineNumber: 'OFF-C07-0003',
          receiptId: '77777777-7777-4777-8777-777777777777',
          receiptOfflineNumber: 'OFF-C07-0004',
          amount: 500,
        },
      ],
    };

    it('books the tests with the counter IDs and numbers on the capture day', async () => {
      prisma.patient.findFirst.mockResolvedValue(savedVisit.patient);
      prisma.labOrder.findMany.mockResolvedValueOnce([]).mockResolvedValue([{ id: lab.tests[0].orderId, orderNumber: 'LAB-20261211-0012', offlineNumber: 'OFF-C07-0003' }]);
      prisma.receipt.findMany.mockResolvedValue([{ id: lab.tests[0].receiptId, receiptNumber: 'REC-20261211-0092', offlineNumber: 'OFF-C07-0004', totalAmount: 500 }]);

      const [result] = await service.upload(device, [lab as any]);

      expect(result.status).toBe('saved');
      const [dto, user, capture] = labOrders.createBatch.mock.calls[0];
      expect(dto).toEqual(expect.objectContaining({ hospitalId: 'hospital-1', patientId: registration.patientId, orderedById: 'user-1' }));
      expect(user).toEqual({ id: 'user-1', role: 'REGISTRATION_STAFF' });
      expect(capture.orders[0]).toEqual(expect.objectContaining({ orderId: lab.tests[0].orderId, receiptId: lab.tests[0].receiptId }));
      expect(prisma.auditLog.create.mock.calls[0][0].data.description).toContain('LAB-20261211-0012 (slip OFF-C07-0003)');
    });

    it('waits for the patient when the registration has not arrived', async () => {
      prisma.patient.findFirst.mockResolvedValue(null);

      const [result] = await service.upload(device, [lab as any]);

      expect(result).toEqual(expect.objectContaining({ status: 'rejected', retryable: true, error: expect.stringContaining('not on the server yet') }));
      expect(labOrders.createBatch).not.toHaveBeenCalled();
    });

    it('answers "already" when every order was saved before', async () => {
      prisma.labOrder.findMany.mockResolvedValue([{ id: lab.tests[0].orderId, orderNumber: 'LAB-1', offlineNumber: 'OFF-C07-0003' }]);

      const [result] = await service.upload(device, [lab as any]);

      expect(result.status).toBe('already');
      expect(labOrders.createBatch).not.toHaveBeenCalled();
    });
  });
});

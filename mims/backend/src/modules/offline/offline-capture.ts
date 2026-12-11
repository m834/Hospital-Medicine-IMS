export interface OfflineCapture {
  deviceId: string;
  counterCode: string;
  capturedAt: Date;
}

export interface OfflineVisitCapture extends OfflineCapture {
  visitId: string;
  visitOfflineNumber: string;
  tokenNumber?: number;
  receiptId?: string;
  receiptOfflineNumber?: string;
}

export interface OfflinePatientCapture extends OfflineVisitCapture {
  patientId?: string;
  existingPatientId?: string;
  mrnCode?: string;
}

export interface OfflineLabOrderCapture {
  labTestId: string;
  orderId: string;
  offlineNumber: string;
  receiptId: string;
  receiptOfflineNumber: string;
}

export interface OfflineLabCapture extends OfflineCapture {
  orders: OfflineLabOrderCapture[];
}

export function offlineFields(capture: OfflineCapture, offlineNumber: string) {
  return {
    offlineNumber,
    offlineDeviceId: capture.deviceId,
    offlineCapturedAt: capture.capturedAt,
  };
}

export function counterNumber(counterCode: string): number {
  return Number(/^C(\d+)$/.exec(counterCode)?.[1] ?? NaN);
}

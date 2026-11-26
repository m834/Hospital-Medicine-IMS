"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useAuthStore } from "@/stores/auth.store";
import api, { getErrorMessage } from "@/lib/api";

export interface LabOrder {
  id: string;
  hospitalId: string;
  patientId: string;
  visitId?: string;
  labTestId: string;
  orderNumber: string;
  orderedById: string;
  priority: "ROUTINE" | "URGENT" | "STAT";
  clinicalNotes?: string;
  status: "PENDING" | "SAMPLE_COLLECTED" | "IN_PROGRESS" | "COMPLETED" | "APPROVED" | "CANCELLED";
  sampleCollectedAt?: string;
  sampleCollectedById?: string;
  sampleType?: string;
  sampleNotes?: string;
  resultsEnteredAt?: string;
  resultsEnteredById?: string;
  results?: any;
  resultNotes?: string;
  resultFiles?: any[];
  resultsApprovedAt?: string;
  resultsApprovedById?: string;
  approvalNotes?: string;
  paymentStatus: string;
  amountPaid: number;
  slipPrintCount: number;
  slipLastPrintedAt?: string;
  /** Set when a super admin deleted it: shown and worked as usual, but counted in no revenue. */
  deletedAt?: string | null;
  deletedById?: string | null;
  deletedBy?: { fullName: string } | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  hospital?: { id: string; name: string };
  patient?: {
    id: string;
    nrNumber: string;
    fullName: string;
    mobile?: string;
    gender?: string;
    dob?: string;
  };
  visit?: { id: string; tokenNumber: number; visitDate: string };
  labTest?: {
    id: string;
    testCode: string;
    testName: string;
    testCategory: string;
    price: number;
    turnaroundTime?: string;
    requirements?: string;
    normalRange?: any;
  };
  orderedBy?: { id: string; fullName: string; role: string };
  sampleCollectedBy?: { fullName: string };
  resultsEnteredBy?: { fullName: string };
  resultsApprovedBy?: { fullName: string; role: string };
}

export interface CreateLabOrderInput {
  hospitalId: string;
  patientId: string;
  visitId?: string;
  labTestId: string;
  orderedById: string;
  priority?: "ROUTINE" | "URGENT" | "STAT";
  clinicalNotes?: string;
  /**
   * Book the order on a past date (YYYY-MM-DD). The server accepts it only
   * from a registration manager or an admin, and logs every use of it.
   */
  orderedAt?: string;
}

export interface CollectSampleInput {
  sampleCollectedById: string;
  sampleType?: string;
  sampleNotes?: string;
}

export interface EnterResultInput {
  resultsEnteredById: string;
  results: any;
  resultNotes?: string;
  resultFiles?: any[];
}

export interface ApproveResultInput {
  resultsApprovedById: string;
  approvalNotes?: string;
}

/**
 * How many rows the lab work lists (queue, results, approval) load at most.
 * A list that comes back this long may have more behind it; the screens say
 * so and offer dates to narrow it.
 */
export const LAB_LIST_LIMIT = 200;

export function useLabOrders(
  hospitalId: string,
  filters?: {
    patientId?: string;
    visitId?: string;
    status?: string;
    priority?: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
  }
) {
  const { token } = useAuthStore();
  return useQuery({
    queryKey: ["labOrders", hospitalId, filters],
    queryFn: async () => {
      const params: Record<string, string> = { hospitalId };
      if (filters?.patientId) params.patientId = filters.patientId;
      if (filters?.visitId) params.visitId = filters.visitId;
      if (filters?.status) params.status = filters.status;
      if (filters?.priority) params.priority = filters.priority;
      if (filters?.startDate) params.startDate = filters.startDate;
      if (filters?.endDate) params.endDate = filters.endDate;
      if (filters?.limit) params.limit = String(filters.limit);

      const { data } = await api.get(`/lab-orders`, { params });
      // Handle both wrapped and unwrapped responses
      return (data?.data || data) as LabOrder[];
    },
    enabled: !!hospitalId && !!token,
  });
}

export function useLabOrder(id: string) {
  const { token } = useAuthStore();
  return useQuery({
    queryKey: ["labOrders", id],
    queryFn: async () => {
      const { data } = await api.get(`/lab-orders/${id}`);
      return (data?.data || data) as LabOrder;
    },
    enabled: !!id && !!token,
  });
}

export function usePendingLabOrders(
  hospitalId: string,
  filters: { startDate?: string; endDate?: string } = {},
) {
  const { token } = useAuthStore();
  return useQuery({
    queryKey: ["labOrders", "pending", hospitalId, filters.startDate || null, filters.endDate || null],
    queryFn: async () => {
      const { data } = await api.get(`/lab-orders/pending`, {
        params: {
          hospitalId,
          limit: LAB_LIST_LIMIT,
          ...(filters.startDate && filters.endDate
            ? { startDate: filters.startDate, endDate: filters.endDate }
            : {}),
        },
      });
      // Handle both wrapped and unwrapped responses
      return (data?.data || data) as LabOrder[];
    },
    enabled: !!hospitalId && !!token,
    refetchInterval: 10000, // Auto-refresh every 10 seconds
  });
}

export function usePatientLabOrders(patientId: string) {
  const { token } = useAuthStore();
  return useQuery({
    queryKey: ["labOrders", "patient", patientId],
    queryFn: async () => {
      const { data } = await api.get(`/lab-orders/patient/${patientId}`);
      return (data?.data || data) as LabOrder[];
    },
    enabled: !!patientId && !!token,
  });
}

export function useLabOrderStats(hospitalId: string) {
  const { token } = useAuthStore();
  return useQuery({
    queryKey: ["labOrderStats", hospitalId],
    queryFn: async () => {
      const { data } = await api.get(`/lab-orders/statistics`, { params: { hospitalId } });
      return data?.data || data;
    },
    enabled: !!hospitalId && !!token,
    refetchInterval: 30000, // Refresh every 30 seconds
  });
}

/**
 * @param options.silent suppresses the success toast. The lab order desk
 * creates an order and prints its slip in one click, and reports the outcome on
 * the form itself — a toast per test would stack up behind the printer.
 */
/** Every test for one patient, booked in one request. */
export interface CreateLabOrderBatchInput {
  hospitalId: string;
  patientId: string;
  visitId?: string;
  orderedById: string;
  clinicalNotes?: string;
  /** Past date (YYYY-MM-DD) — managers only, as for a single order. */
  orderedAt?: string;
  tests: { labTestId: string; priority?: "ROUTINE" | "URGENT" | "STAT" }[];
}

/**
 * Book every test for one patient in one request and one transaction. Either
 * all the orders and receipts are saved or none are, and the desk waits on a
 * single round trip instead of one per test. Errors are left to the caller.
 */
export function useCreateLabOrderBatch() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: CreateLabOrderBatchInput) => {
      const res = await api.post(`/lab-orders/batch`, data);
      return res.data as LabOrder[];
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["labOrders", variables.hospitalId] });
      queryClient.invalidateQueries({ queryKey: ["labOrderStats", variables.hospitalId] });
    },
  });
}

export function useCreateLabOrder(options?: { silent?: boolean }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (data: CreateLabOrderInput) => {
      try {
        const res = await api.post(`/lab-orders`, data);
        return res.data;
      } catch (error) {
        throw new Error(getErrorMessage(error) || "Failed to create lab order");
      }
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["labOrders", variables.hospitalId] });
      queryClient.invalidateQueries({ queryKey: ["labOrderStats", variables.hospitalId] });
      if (!options?.silent) toast({ title: "Lab order created successfully" });
    },
    onError: (error: Error) => {
      if (options?.silent) return;
      toast({
        title: "Failed to create lab order",
        description: error.message,
        variant: "destructive",
      });
    },
  });
}

export function useCollectSample() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async ({ orderId, data }: { orderId: string; data: CollectSampleInput }) => {
      try {
        const res = await api.post(`/lab-orders/${orderId}/collect-sample`, data);
        return res.data;
      } catch (error) {
        throw new Error(getErrorMessage(error) || "Failed to collect sample");
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["labOrders"] });
      queryClient.invalidateQueries({ queryKey: ["labOrders", "pending"] });
      toast({ title: "Sample collected successfully" });
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to collect sample",
        description: error.message,
        variant: "destructive",
      });
    },
  });
}

export function useEnterResult() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async ({ orderId, data }: { orderId: string; data: EnterResultInput }) => {
      try {
        const res = await api.post(`/lab-orders/${orderId}/enter-result`, data);
        return res.data;
      } catch (error) {
        throw new Error(getErrorMessage(error) || "Failed to enter result");
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["labOrders"] });
      toast({ title: "Result entered successfully" });
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to enter result",
        description: error.message,
        variant: "destructive",
      });
    },
  });
}

export function useApproveResult() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async ({ orderId, data }: { orderId: string; data: ApproveResultInput }) => {
      try {
        const res = await api.post(`/lab-orders/${orderId}/approve-result`, data);
        return res.data;
      } catch (error) {
        throw new Error(getErrorMessage(error) || "Failed to approve result");
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["labOrders"] });
      toast({ title: "Result approved successfully" });
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to approve result",
        description: error.message,
        variant: "destructive",
      });
    },
  });
}

export async function downloadLabResultPdf(orderId: string, _token?: string) {
  const response = await api.get(`/lab-orders/${orderId}/pdf`, {
    responseType: "blob",
  });

  const blob = response.data as Blob;
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `lab-result-${orderId}.pdf`;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
}

import * as React from "react";
import { Loader2, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import api, { getErrorMessage } from "@/lib/api";

/** Mirrors LAB_ORDER_DELETE_ROLES on the server, which is what enforces it. */
export const LAB_ORDER_DELETE_ROLES: string[] = ["SUPER_ADMIN"];

export interface DeletableLabOrder {
  id: string;
  orderNumber: string;
  labTest?: { testName?: string } | null;
  patient?: { fullName?: string } | null;
}

/**
 * Delete a lab test from the Test List. Super admin only. Asks first. The
 * test stays everywhere as usual but stops counting in revenue; Revive
 * brings it back into revenue.
 */
export function DeleteLabOrderButton({
  order,
  user,
  onDeleted,
}: {
  order: DeletableLabOrder;
  user: { role: string } | null | undefined;
  onDeleted: (order: DeletableLabOrder) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [error, setError] = React.useState("");

  if (!user || !LAB_ORDER_DELETE_ROLES.includes(user.role)) return null;

  const handleDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    setError("");
    try {
      await api.delete(`/lab-orders/${order.id}`);
      setOpen(false);
      onDeleted(order);
    } catch (err) {
      setError(getErrorMessage(err) || "Could not delete this lab test.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="text-red-600 hover:text-red-700"
        onClick={() => {
          setError("");
          setOpen(true);
        }}
        aria-label={`Delete ${order.orderNumber}`}
      >
        <Trash2 className="h-4 w-4" />
      </Button>

      <Dialog open={open} onOpenChange={(next) => !deleting && setOpen(next)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this lab test?</DialogTitle>
            <DialogDescription>
              {order.orderNumber} — {order.labTest?.testName || "Lab test"} for{" "}
              {order.patient?.fullName || "this patient"}.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            The test stays in every list and can still be printed and worked on as usual, but its
            price stops counting in every revenue report. A super admin can revive it at any time.
          </p>
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
              {deleting ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Revive a deleted lab test. Super admin only. Its receipt goes back, so it
 * counts in revenue again exactly as before it was deleted.
 */
export function RestoreLabOrderButton({
  order,
  user,
  onRestored,
}: {
  order: DeletableLabOrder;
  user: { role: string } | null | undefined;
  onRestored: (order: DeletableLabOrder) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [restoring, setRestoring] = React.useState(false);
  const [error, setError] = React.useState("");

  if (!user || !LAB_ORDER_DELETE_ROLES.includes(user.role)) return null;

  const handleRestore = async () => {
    if (restoring) return;
    setRestoring(true);
    setError("");
    try {
      await api.post(`/lab-orders/${order.id}/restore`);
      setOpen(false);
      onRestored(order);
    } catch (err) {
      setError(getErrorMessage(err) || "Could not revive this lab test.");
    } finally {
      setRestoring(false);
    }
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="text-emerald-700 hover:text-emerald-800"
        onClick={() => {
          setError("");
          setOpen(true);
        }}
        aria-label={`Revive ${order.orderNumber}`}
      >
        <RotateCcw className="mr-2 h-4 w-4" />
        Revive
      </Button>

      <Dialog open={open} onOpenChange={(next) => !restoring && setOpen(next)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revive this lab test?</DialogTitle>
            <DialogDescription>
              {order.orderNumber} — {order.labTest?.testName || "Lab test"} for{" "}
              {order.patient?.fullName || "this patient"}.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Its receipt is put back and it counts in Lab Revenue again, on the day it was
            originally booked.
          </p>
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={restoring}>
              Cancel
            </Button>
            <Button onClick={handleRestore} disabled={restoring}>
              {restoring ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}
              {restoring ? "Reviving..." : "Revive"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

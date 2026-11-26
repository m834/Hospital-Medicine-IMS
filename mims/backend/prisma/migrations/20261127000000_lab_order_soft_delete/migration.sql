-- Lab orders are deleted softly: they stay listed and workable as usual,
-- and count in no revenue. The receipt raised for the order is moved into
-- deleted_receipts while it is deleted, and put back when it is revived.
ALTER TABLE "lab_orders" ADD COLUMN "deleted_at" TIMESTAMP(3);
ALTER TABLE "lab_orders" ADD COLUMN "deleted_by_id" TEXT;
ALTER TABLE "lab_orders" ADD COLUMN "deleted_receipts" JSONB;

CREATE INDEX "lab_orders_deleted_at_idx" ON "lab_orders"("deleted_at");

ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

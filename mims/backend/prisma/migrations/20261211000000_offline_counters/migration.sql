-- AlterTable
ALTER TABLE "visits" ADD COLUMN     "offline_captured_at" TIMESTAMP(3),
ADD COLUMN     "offline_device_id" TEXT,
ADD COLUMN     "offline_number" TEXT;

-- AlterTable
ALTER TABLE "receipts" ADD COLUMN     "offline_captured_at" TIMESTAMP(3),
ADD COLUMN     "offline_device_id" TEXT,
ADD COLUMN     "offline_number" TEXT;

-- AlterTable
ALTER TABLE "lab_orders" ADD COLUMN     "offline_captured_at" TIMESTAMP(3),
ADD COLUMN     "offline_device_id" TEXT,
ADD COLUMN     "offline_number" TEXT;

-- CreateTable
CREATE TABLE "counter_devices" (
    "id" TEXT NOT NULL,
    "hospital_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "secret_hash" TEXT NOT NULL,
    "registered_by_id" TEXT NOT NULL,
    "app_version" TEXT,
    "last_seen_at" TIMESTAMP(3),
    "last_upload_at" TIMESTAMP(3),
    "pending_count" INTEGER NOT NULL DEFAULT 0,
    "clock_skew_seconds" INTEGER,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "counter_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mrn_leases" (
    "code" TEXT NOT NULL,
    "hospital_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "leased_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "used_at" TIMESTAMP(3),

    CONSTRAINT "mrn_leases_pkey" PRIMARY KEY ("code")
);

-- CreateIndex
CREATE UNIQUE INDEX "counter_devices_hospital_id_code_key" ON "counter_devices"("hospital_id", "code");

-- CreateIndex
CREATE INDEX "mrn_leases_device_id_used_at_idx" ON "mrn_leases"("device_id", "used_at");

-- CreateIndex
CREATE UNIQUE INDEX "visits_hospital_id_offline_number_key" ON "visits"("hospital_id", "offline_number");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_hospital_id_offline_number_key" ON "receipts"("hospital_id", "offline_number");

-- CreateIndex
CREATE UNIQUE INDEX "lab_orders_hospital_id_offline_number_key" ON "lab_orders"("hospital_id", "offline_number");

-- AddForeignKey
ALTER TABLE "counter_devices" ADD CONSTRAINT "counter_devices_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospitals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrn_leases" ADD CONSTRAINT "mrn_leases_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "counter_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- AlterTable: record when a waitlisted registration was automatically promoted to CONFIRMED (US21)
ALTER TABLE "registrations" ADD COLUMN "promoted_at" TIMESTAMPTZ(3);

-- CreateIndex: fast FIFO waitlist lookup and position shifting per event (US20 / US21)
CREATE INDEX "registrations_event_id_status_position_idx" ON "registrations"("event_id", "status", "position");

ALTER TABLE "Ticket" ADD COLUMN "dueAt" TIMESTAMP(3);
CREATE INDEX "Ticket_dueAt_status_idx" ON "Ticket"("dueAt", "status");

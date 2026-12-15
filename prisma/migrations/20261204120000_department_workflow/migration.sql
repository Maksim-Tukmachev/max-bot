ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'MANAGER';
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'EXECUTOR';

ALTER TYPE "TicketStatus" ADD VALUE IF NOT EXISTS 'DISTRIBUTION';
ALTER TYPE "TicketStatus" ADD VALUE IF NOT EXISTS 'ASSIGNED';
ALTER TYPE "TicketStatus" ADD VALUE IF NOT EXISTS 'QUALITY_CHECK';
ALTER TYPE "TicketStatus" ADD VALUE IF NOT EXISTS 'REVISION';
ALTER TYPE "TicketStatus" ADD VALUE IF NOT EXISTS 'REJECTED';

CREATE TABLE "Department" (
  "id" SERIAL NOT NULL,
  "name" VARCHAR(200) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Department_name_key" ON "Department"("name");
INSERT INTO "Department" ("name", "sortOrder") VALUES
  ('Хозяйственный отдел', 0),
  ('Сисадмины / IT', 1),
  ('Ремонтники', 2),
  ('Административный отдел', 3),
  ('Другие подразделения', 4)
ON CONFLICT ("name") DO NOTHING;

ALTER TABLE "User" ADD COLUMN "departmentId" INTEGER;
ALTER TABLE "Ticket" ADD COLUMN "departmentId" INTEGER;
ALTER TABLE "Ticket" ADD COLUMN "assignedManagerId" INTEGER;
ALTER TABLE "Ticket" ADD COLUMN "assignedExecutorId" INTEGER;

CREATE INDEX "User_departmentId_role_isActive_idx" ON "User"("departmentId", "role", "isActive");
CREATE INDEX "Ticket_departmentId_status_idx" ON "Ticket"("departmentId", "status");
CREATE INDEX "Ticket_assignedManagerId_status_idx" ON "Ticket"("assignedManagerId", "status");
CREATE INDEX "Ticket_assignedExecutorId_status_idx" ON "Ticket"("assignedExecutorId", "status");

ALTER TABLE "User" ADD CONSTRAINT "User_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_assignedManagerId_fkey" FOREIGN KEY ("assignedManagerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_assignedExecutorId_fkey" FOREIGN KEY ("assignedExecutorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Старые активные заявки остаются управляемыми их прежними исполнителями.
UPDATE "Ticket" SET "assignedExecutorId" = "assignedAdminId" WHERE "assignedAdminId" IS NOT NULL;

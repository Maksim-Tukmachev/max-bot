ALTER TYPE "SessionState" ADD VALUE IF NOT EXISTS 'SELECT_DEPARTMENTS';

DO $$
DECLARE old_id INTEGER; new_id INTEGER;
BEGIN
  SELECT id INTO old_id FROM "Department" WHERE "name" = 'Ремонтники';
  SELECT id INTO new_id FROM "Department" WHERE "name" = 'АХЧ';
  IF old_id IS NOT NULL AND new_id IS NOT NULL THEN
    UPDATE "TicketCategory" SET "departmentId" = new_id WHERE "departmentId" = old_id;
    UPDATE "User" SET "departmentId" = new_id WHERE "departmentId" = old_id;
    UPDATE "Ticket" SET "departmentId" = new_id WHERE "departmentId" = old_id;
    DELETE FROM "Department" WHERE id = old_id;
  ELSIF old_id IS NOT NULL THEN
    UPDATE "Department" SET "name" = 'АХЧ' WHERE id = old_id;
  END IF;
END $$;

CREATE TABLE "DepartmentBranch" (
  "id" SERIAL NOT NULL,
  "departmentId" INTEGER NOT NULL,
  "branchId" INTEGER NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "DepartmentBranch_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StaffAssignment" (
  "id" SERIAL NOT NULL,
  "userId" INTEGER NOT NULL,
  "departmentId" INTEGER NOT NULL,
  "branchId" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StaffAssignment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TicketDepartment" (
  "id" SERIAL NOT NULL,
  "ticketId" INTEGER NOT NULL,
  "departmentId" INTEGER NOT NULL,
  "branchId" INTEGER NOT NULL,
  "assignedManagerId" INTEGER,
  "assignedExecutorId" INTEGER,
  "isPrimary" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TicketDepartment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DepartmentBranch_departmentId_branchId_key" ON "DepartmentBranch"("departmentId", "branchId");
CREATE INDEX "DepartmentBranch_branchId_isActive_idx" ON "DepartmentBranch"("branchId", "isActive");
CREATE UNIQUE INDEX "StaffAssignment_userId_departmentId_branchId_key" ON "StaffAssignment"("userId", "departmentId", "branchId");
CREATE INDEX "StaffAssignment_departmentId_branchId_userId_idx" ON "StaffAssignment"("departmentId", "branchId", "userId");
CREATE UNIQUE INDEX "TicketDepartment_ticketId_departmentId_key" ON "TicketDepartment"("ticketId", "departmentId");
CREATE INDEX "TicketDepartment_departmentId_branchId_isActive_idx" ON "TicketDepartment"("departmentId", "branchId", "isActive");
CREATE INDEX "TicketDepartment_assignedManagerId_isActive_idx" ON "TicketDepartment"("assignedManagerId", "isActive");
CREATE INDEX "TicketDepartment_assignedExecutorId_isActive_idx" ON "TicketDepartment"("assignedExecutorId", "isActive");

ALTER TABLE "DepartmentBranch" ADD CONSTRAINT "DepartmentBranch_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DepartmentBranch" ADD CONSTRAINT "DepartmentBranch_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffAssignment" ADD CONSTRAINT "StaffAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffAssignment" ADD CONSTRAINT "StaffAssignment_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffAssignment" ADD CONSTRAINT "StaffAssignment_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketDepartment" ADD CONSTRAINT "TicketDepartment_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketDepartment" ADD CONSTRAINT "TicketDepartment_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TicketDepartment" ADD CONSTRAINT "TicketDepartment_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TicketDepartment" ADD CONSTRAINT "TicketDepartment_assignedManagerId_fkey" FOREIGN KEY ("assignedManagerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TicketDepartment" ADD CONSTRAINT "TicketDepartment_assignedExecutorId_fkey" FOREIGN KEY ("assignedExecutorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "DepartmentBranch" ("departmentId", "branchId")
SELECT d.id, b.id FROM "Department" d CROSS JOIN "Branch" b
ON CONFLICT ("departmentId", "branchId") DO NOTHING;

INSERT INTO "StaffAssignment" ("userId", "departmentId", "branchId")
SELECT u.id, u."departmentId", b.id
FROM "User" u CROSS JOIN "Branch" b
WHERE u."departmentId" IS NOT NULL AND u.role IN ('MANAGER', 'EXECUTOR')
ON CONFLICT ("userId", "departmentId", "branchId") DO NOTHING;

INSERT INTO "TicketDepartment" ("ticketId", "departmentId", "branchId", "assignedManagerId", "assignedExecutorId", "isPrimary")
SELECT t.id, t."departmentId", t."branchId", t."assignedManagerId", t."assignedExecutorId", true
FROM "Ticket" t WHERE t."departmentId" IS NOT NULL
ON CONFLICT ("ticketId", "departmentId") DO NOTHING;

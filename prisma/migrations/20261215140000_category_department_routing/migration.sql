ALTER TABLE "TicketCategory" ADD COLUMN "departmentId" INTEGER;

UPDATE "TicketCategory" c SET "departmentId" = d.id
FROM "Department" d
WHERE (c.name = 'IT и оргтехника' AND d.name = 'Сисадмины / IT')
   OR (c.name IN ('Ремонт помещений', 'Сантехника и электрика') AND d.name = 'Ремонтники')
   OR (c.name = 'Хозяйственное обеспечение' AND d.name = 'Хозяйственный отдел')
   OR (c.name = 'Административный вопрос' AND d.name = 'Административный отдел')
   OR (c.name = 'Другое' AND d.name = 'Другие подразделения');

UPDATE "TicketCategory" SET "departmentId" = (SELECT id FROM "Department" ORDER BY "sortOrder", id LIMIT 1)
WHERE "departmentId" IS NULL;

ALTER TABLE "TicketCategory" ALTER COLUMN "departmentId" SET NOT NULL;
CREATE INDEX "TicketCategory_departmentId_isActive_idx" ON "TicketCategory"("departmentId", "isActive");
ALTER TABLE "TicketCategory" ADD CONSTRAINT "TicketCategory_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

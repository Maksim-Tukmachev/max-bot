ALTER TYPE "SessionState" ADD VALUE IF NOT EXISTS 'SELECT_CATEGORY';

CREATE TABLE "TicketCategory" (
  "id" SERIAL NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "TicketCategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TicketCategory_name_key" ON "TicketCategory"("name");

INSERT INTO "TicketCategory" ("name", "sortOrder") VALUES
  ('IT и оргтехника', 0),
  ('Ремонт помещений', 1),
  ('Сантехника и электрика', 2),
  ('Хозяйственное обеспечение', 3),
  ('Административный вопрос', 4),
  ('Другое', 5);

ALTER TABLE "Ticket" ADD COLUMN "categoryId" INTEGER;
UPDATE "Ticket" SET "categoryId" = (SELECT "id" FROM "TicketCategory" WHERE "name" = 'Другое');
ALTER TABLE "Ticket" ALTER COLUMN "categoryId" SET NOT NULL;
CREATE INDEX "Ticket_categoryId_createdAt_idx" ON "Ticket"("categoryId", "createdAt");
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "TicketCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

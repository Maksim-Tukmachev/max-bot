CREATE TYPE "AttachmentKind" AS ENUM ('IMAGE', 'FILE');
ALTER TABLE "TicketAttachment"
  ADD COLUMN "kind" "AttachmentKind" NOT NULL DEFAULT 'IMAGE',
  ADD COLUMN "fileName" VARCHAR(255),
  ADD COLUMN "fileSize" INTEGER;
CREATE INDEX "TicketAttachment_ticketId_kind_idx" ON "TicketAttachment"("ticketId", "kind");

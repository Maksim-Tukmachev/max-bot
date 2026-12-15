ALTER TABLE "Ticket" ADD COLUMN "qualityRating" INTEGER;
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_qualityRating_check" CHECK ("qualityRating" IS NULL OR "qualityRating" BETWEEN 1 AND 5);

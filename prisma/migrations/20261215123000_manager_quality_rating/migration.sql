ALTER TABLE "Ticket" ADD COLUMN "managerRating" INTEGER;
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_managerRating_check" CHECK ("managerRating" IS NULL OR "managerRating" BETWEEN 1 AND 5);

import type { TicketCategory } from '@prisma/client';
import type { Db } from '../utils/prisma';

export class CategoryRepository {
  listActive(db: Db): Promise<TicketCategory[]> {
    return db.ticketCategory.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  }

  findActiveById(db: Db, id: number): Promise<TicketCategory | null> {
    return db.ticketCategory.findFirst({ where: { id, isActive: true } });
  }
}

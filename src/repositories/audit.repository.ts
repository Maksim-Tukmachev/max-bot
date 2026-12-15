import type { Prisma } from '@prisma/client';
import type { Db } from '../utils/prisma';

export interface AuditEntry {
  actorId: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}

export class AuditRepository {
  add(db: Db, entry: AuditEntry) {
    return db.auditLog.create({
      data: {
        actorId: entry.actorId,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId === undefined || entry.entityId === null ? null : String(entry.entityId),
        metadata: entry.metadata ?? undefined,
        ipAddress: entry.ipAddress ?? null,
      },
    });
  }

  async listPage(db: Db, actions: readonly string[] | null, skip: number, take: number) {
    const where = actions ? { action: { in: [...actions] } } : {};
    const [rows, total] = await Promise.all([
      db.auditLog.findMany({ where, include: { actor: true }, orderBy: { id: 'desc' }, skip, take }),
      db.auditLog.count({ where }),
    ]);
    const ticketIds = [...new Set(rows.filter((r) => r.entityType === 'Ticket' && r.entityId).map((r) => Number(r.entityId)))].filter(Number.isInteger);
    const tickets = ticketIds.length
      ? await db.ticket.findMany({ where: { id: { in: ticketIds } }, select: { id: true, number: true } })
      : [];
    const numberById = new Map(tickets.map((t) => [t.id, t.number]));
    return { rows, total, numberById };
  }

  listForEntity(db: Db, entityType: string, entityId: string | number, actions: readonly string[]) {
    return db.auditLog.findMany({
      where: { entityType, entityId: String(entityId), action: { in: [...actions] } },
      include: { actor: true },
      orderBy: { createdAt: 'asc' },
    });
  }
}

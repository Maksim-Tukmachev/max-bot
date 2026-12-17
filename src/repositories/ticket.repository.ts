import { AttachmentKind, Prisma, TicketStatus } from '@prisma/client';
import type { Db } from '../utils/prisma';

export const ticketInclude = {
  branch: true,
  category: true,
  user: true,
  assignedAdmin: true,
  department: true,
  assignedManager: true,
  assignedExecutor: true,
  participatingDepartments: {
    where: { isActive: true },
    include: { department: true, branch: true, assignedManager: true, assignedExecutor: true },
    orderBy: [{ isPrimary: 'desc' as const }, { createdAt: 'asc' as const }],
  },
  _count: { select: { attachments: true } },
} satisfies Prisma.TicketInclude;

export type TicketWithRelations = Prisma.TicketGetPayload<{ include: typeof ticketInclude }>;

export interface TicketListFilter {
  statuses?: readonly TicketStatus[];
  userId?: number;
  assignedAdminId?: number;
  departmentId?: number;
  departmentIds?: readonly number[];
  departmentScopes?: readonly { departmentId: number; branchId: number }[];
  assignedManagerId?: number;
  assignedExecutorId?: number;
}

/** Prisma `contains` не экранирует % и _ — делаем это сами, чтобы поиск был буквальным. */
export const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&');

export interface ArchiveFilter {
  since: Date | null;
  branchId: number | null;
  query: string | null;
}

export interface PhotoData {
  token: string;
  photoId?: number;
}

export interface FileData {
  token: string;
  fileName: string;
  fileSize: number;
}

export interface CreateTicketData {
  userId: number;
  categoryId: number;
  branchId: number;
  room: string;
  description: string;
  departmentId?: number;
  status?: TicketStatus;
}

export class TicketRepository {
  create(db: Db, data: CreateTicketData): Promise<TicketWithRelations> {
    return db.ticket.create({ data, include: ticketInclude });
  }

  async addParticipatingDepartments(db: Db, ticketId: number, branchId: number, departmentIds: readonly number[], primaryDepartmentId: number): Promise<void> {
    await db.ticketDepartment.createMany({
      data: departmentIds.map((departmentId) => ({ ticketId, branchId, departmentId, isPrimary: departmentId === primaryDepartmentId })),
      skipDuplicates: true,
    });
  }

  /** Закрытые заявки по убыванию даты закрытия. Поиск — параметризованный ILIKE (Prisma экранирует % и _). */
  async listArchive(db: Db, filter: ArchiveFilter, skip: number, take: number): Promise<{ items: TicketWithRelations[]; total: number }> {
    const where: Prisma.TicketWhereInput = {
      status: TicketStatus.CLOSED,
      ...(filter.since ? { closedAt: { gte: filter.since } } : {}),
      ...(filter.branchId !== null ? { branchId: filter.branchId } : {}),
      ...(filter.query
        ? {
            OR: [
              { description: { contains: escapeLike(filter.query), mode: 'insensitive' } },
              { room: { contains: escapeLike(filter.query), mode: 'insensitive' } },
              { user: { displayName: { contains: escapeLike(filter.query), mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      db.ticket.findMany({ where, include: ticketInclude, orderBy: [{ closedAt: 'desc' }, { id: 'desc' }], skip, take }),
      db.ticket.count({ where }),
    ]);
    return { items, total };
  }

  async addAttachments(db: Db, ticketId: number, uploadedById: number, photos: readonly PhotoData[], files: readonly FileData[] = []): Promise<void> {
    if (photos.length === 0 && files.length === 0) return;
    await db.ticketAttachment.createMany({
      data: [
        ...photos.map((p) => ({ ticketId, uploadedById, token: p.token, photoId: p.photoId ?? null, kind: AttachmentKind.IMAGE })),
        ...files.map((f) => ({ ticketId, uploadedById, token: f.token, kind: AttachmentKind.FILE, fileName: f.fileName, fileSize: f.fileSize })),
      ],
    });
  }

  async attachmentTokens(db: Db, ticketId: number): Promise<string[]> {
    const rows = await db.ticketAttachment.findMany({ where: { ticketId, kind: AttachmentKind.IMAGE }, orderBy: { id: 'asc' }, select: { token: true } });
    return rows.map((r) => r.token);
  }

  async fileTokens(db: Db, ticketId: number): Promise<string[]> {
    const rows = await db.ticketAttachment.findMany({ where: { ticketId, kind: AttachmentKind.FILE }, orderBy: { id: 'asc' }, select: { token: true } });
    return rows.map((r) => r.token);
  }

  countCreatedSince(db: Db, userId: number, since: Date): Promise<number> {
    return db.ticket.count({ where: { userId, createdAt: { gte: since } } });
  }

  findByNumber(db: Db, number: number): Promise<TicketWithRelations | null> {
    return db.ticket.findUnique({ where: { number }, include: ticketInclude });
  }

  private where(filter: TicketListFilter): Prisma.TicketWhereInput {
    return {
      ...(filter.statuses ? { status: { in: [...filter.statuses] } } : {}),
      ...(filter.userId !== undefined ? { userId: filter.userId } : {}),
      ...(filter.assignedAdminId !== undefined ? { assignedAdminId: filter.assignedAdminId } : {}),
      ...(filter.departmentId !== undefined ? { departmentId: filter.departmentId } : {}),
      ...(filter.departmentIds !== undefined
        ? { OR: [{ departmentId: { in: [...filter.departmentIds] } }, { participatingDepartments: { some: { departmentId: { in: [...filter.departmentIds] }, isActive: true } } }] }
        : {}),
      ...(filter.departmentScopes !== undefined
        ? {
            OR: filter.departmentScopes.flatMap((scope) => [
              { departmentId: scope.departmentId, branchId: scope.branchId },
              { branchId: scope.branchId, participatingDepartments: { some: { departmentId: scope.departmentId, isActive: true } } },
            ]),
          }
        : {}),
      ...(filter.assignedManagerId !== undefined ? { assignedManagerId: filter.assignedManagerId } : {}),
      ...(filter.assignedExecutorId !== undefined ? { assignedExecutorId: filter.assignedExecutorId } : {}),
    };
  }

  async list(db: Db, filter: TicketListFilter, skip: number, take: number): Promise<{ items: TicketWithRelations[]; total: number }> {
    const where = this.where(filter);
    const [items, total] = await Promise.all([
      db.ticket.findMany({ where, include: ticketInclude, orderBy: { number: 'desc' }, skip, take }),
      db.ticket.count({ where }),
    ]);
    return { items, total };
  }

  /**
   * Атомарное принятие: условный UPDATE выполняется PostgreSQL под блокировкой строки,
   * поэтому из нескольких одновременных запросов успешным будет ровно один (count = 1).
   */
  async acceptIfFree(db: Db, ticketId: number, adminId: number): Promise<boolean> {
    const result = await db.ticket.updateMany({
      where: { id: ticketId, status: TicketStatus.ASSIGNED, assignedExecutorId: adminId },
      data: { status: TicketStatus.IN_PROGRESS, assignedAdminId: adminId, acceptedAt: new Date() },
    });
    return result.count === 1;
  }

  /** Смена статуса с проверкой ожидаемого старого значения (защита от гонок). */
  async changeStatusIf(db: Db, ticketId: number, from: TicketStatus, to: TicketStatus): Promise<boolean> {
    const now = new Date();
    const result = await db.ticket.updateMany({
      where: { id: ticketId, status: from },
      data: {
        status: to,
        ...(to === TicketStatus.RESOLVED ? { resolvedAt: now } : {}),
        ...(to === TicketStatus.CLOSED ? { closedAt: now, resolvedAt: now } : {}),
        ...(to === TicketStatus.IN_PROGRESS ? { closedAt: null } : {}),
      },
    });
    return result.count === 1;
  }

  async reassignIf(db: Db, ticketId: number, fromAdminId: number | null, toAdminId: number): Promise<boolean> {
    const result = await db.ticket.updateMany({
      where: { id: ticketId, assignedAdminId: fromAdminId, status: { notIn: [TicketStatus.NEW, TicketStatus.CLOSED] } },
      data: { assignedAdminId: toAdminId },
    });
    return result.count === 1;
  }

  async routeToDepartmentIfNew(db: Db, ticketId: number, departmentId: number, managerId: number): Promise<boolean> {
    const result = await db.ticket.updateMany({
      where: { id: ticketId, status: TicketStatus.NEW, departmentId: null },
      data: { status: TicketStatus.DISTRIBUTION, departmentId, assignedManagerId: managerId },
    });
    return result.count === 1;
  }

  async transferToDepartment(db: Db, ticketId: number, branchId: number, departmentId: number, managerId: number | null): Promise<boolean> {
    const result = await db.ticket.updateMany({
      where: { id: ticketId, status: { notIn: [TicketStatus.CLOSED, TicketStatus.REJECTED] } },
      data: {
        status: TicketStatus.DISTRIBUTION,
        departmentId,
        assignedManagerId: managerId,
        assignedExecutorId: null,
        assignedAdminId: null,
        acceptedAt: null,
        dueAt: null,
      },
    });
    if (result.count !== 1) return false;
    await db.ticketDepartment.updateMany({ where: { ticketId }, data: { isPrimary: false } });
    await db.ticketDepartment.upsert({
      where: { ticketId_departmentId: { ticketId, departmentId } },
      create: { ticketId, branchId, departmentId, assignedManagerId: managerId, isPrimary: true, isActive: true },
      update: { branchId, isPrimary: true, isActive: true, assignedManagerId: managerId, assignedExecutorId: null },
    });
    return true;
  }

  async assignExecutorIfRouted(db: Db, ticketId: number, departmentId: number, managerId: number, executorId: number, dueAt: Date): Promise<boolean> {
    const result = await db.ticket.updateMany({
      where: {
        id: ticketId,
        status: TicketStatus.DISTRIBUTION,
        departmentId,
        OR: [{ assignedManagerId: null }, { assignedManagerId: managerId }],
      },
      data: { status: TicketStatus.ASSIGNED, assignedManagerId: managerId, assignedExecutorId: executorId, dueAt },
    });
    if (result.count === 1) {
      await db.ticketDepartment.updateMany({
        where: { ticketId, departmentId },
        data: { assignedManagerId: managerId, assignedExecutorId: executorId },
      });
    }
    return result.count === 1;
  }
}

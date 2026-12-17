import { CommentVisibility, TicketStatus, type PrismaClient, type User } from '@prisma/client';
import { LIMITS } from '../config/constants';
import { AuditAction, AuditEntity } from '../domain/enums';
import { Permission } from '../domain/permissions';
import { ACTIVE_STATUSES, CLOSED_STATUSES } from '../domain/ticket-transitions';
import { BranchRepository } from '../repositories/branch.repository';
import { CategoryRepository } from '../repositories/category.repository';
import { CommentRepository } from '../repositories/comment.repository';
import { TicketHistoryRepository } from '../repositories/ticket-history.repository';
import { TicketRepository, type FileData, type PhotoData, type TicketWithRelations } from '../repositories/ticket.repository';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors';
import { inTransaction } from '../utils/prisma';
import { commentSchema, descriptionSchema, parseInput, roomSchema } from '../security/input';
import type { AuditService } from './audit.service';
import type { NotificationService } from './notification.service';
import type { PermissionService } from './permission.service';
import type { Logger } from '../utils/logger';

export interface TicketDraft {
  /** Optional only for backwards-compatible service callers; UI always requires a category. */
  categoryId?: number;
  departmentIds?: readonly number[];
  branchId: number;
  room: string;
  description: string;
  photos?: readonly PhotoData[];
  files?: readonly FileData[];
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pages: number;
}

export type UserListKind = 'active' | 'closed';

export class TicketService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly tickets: TicketRepository,
    private readonly branches: BranchRepository,
    private readonly categories: CategoryRepository,
    private readonly history: TicketHistoryRepository,
    private readonly comments: CommentRepository,
    private readonly audit: AuditService,
    private readonly permissions: PermissionService,
    private readonly notifications: NotificationService,
    private readonly log: Logger,
  ) {}

  async create(user: User, draft: TicketDraft): Promise<TicketWithRelations> {
    await this.permissions.require(user, Permission.CreateTicket);
    const room = parseInput(roomSchema, draft.room);
    const description = parseInput(descriptionSchema, draft.description);
    if (!room.ok) throw new ValidationError(room.error);
    if (!description.ok) throw new ValidationError(description.error);
    const branch = await this.branches.findActiveById(this.prisma, draft.branchId);
    if (!branch) throw new ValidationError('Выбранный филиал недоступен.');
    const category = draft.categoryId
      ? await this.categories.findActiveById(this.prisma, draft.categoryId)
      : (await this.categories.listActive(this.prisma))[0] ?? null;
    if (!category) throw new ValidationError('Выбранная категория недоступна.');
    const requestedDepartmentIds = [...new Set(draft.departmentIds?.length ? draft.departmentIds : [category.departmentId])];
    const availableDepartments = await this.prisma.department.findMany({
      where: { id: { in: requestedDepartmentIds }, isActive: true, branches: { some: { branchId: branch.id, isActive: true } } },
      select: { id: true },
    });
    if (availableDepartments.length !== requestedDepartmentIds.length) throw new ValidationError('Одно из выбранных подразделений недоступно на этой площадке.');
    const primaryDepartmentId = requestedDepartmentIds.includes(category.departmentId) ? category.departmentId : requestedDepartmentIds[0];
    if (!primaryDepartmentId) throw new ValidationError('Выберите хотя бы одно подразделение.');
    const photos = (draft.photos ?? []).slice(0, LIMITS.MAX_PHOTOS);
    const files = (draft.files ?? []).filter((f) => f.fileSize <= LIMITS.MAX_FILE_SIZE_BYTES).slice(0, LIMITS.MAX_FILES);
    const ticket = await inTransaction(this.prisma, async (tx) => {
      // Блокировка на пользователя: проверка лимита и создание атомарны даже при параллельных запросах.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${user.id})`;
      // Защита администраторов от спама уведомлениями.
      const since = new Date(Date.now() - LIMITS.TICKETS_WINDOW_MINUTES * 60_000);
      if ((await this.tickets.countCreatedSince(tx, user.id, since)) >= LIMITS.TICKETS_PER_WINDOW) {
        throw new ValidationError('Слишком много заявок за короткое время. Попробуйте позже.');
      }
      const created = await this.tickets.create(tx, {
        userId: user.id,
        categoryId: category.id,
        branchId: branch.id,
        room: room.value,
        description: description.value,
        departmentId: primaryDepartmentId,
        status: TicketStatus.DISTRIBUTION,
      });
      await this.tickets.addParticipatingDepartments(tx, created.id, branch.id, requestedDepartmentIds, primaryDepartmentId);
      await this.tickets.addAttachments(tx, created.id, user.id, photos, files);
      await this.history.add(tx, created.id, null, TicketStatus.DISTRIBUTION, user.id);
      await this.audit.record(tx, {
        actorId: user.id,
        action: AuditAction.TicketCreated,
        entityType: AuditEntity.Ticket,
        entityId: created.id,
        metadata: { number: created.number, branchId: branch.id, categoryId: category.id, departmentIds: requestedDepartmentIds, photos: photos.length, files: files.length },
      });
      return created;
    });
    this.log.info({ event: 'ticket.created', ticketId: ticket.id, number: ticket.number, branchId: branch.id, photos: photos.length, files: files.length }, 'ticket created');
    const fresh = (await this.tickets.findByNumber(this.prisma, ticket.number)) ?? ticket;
    await this.notifications.notifyDepartmentManagers(fresh);
    return fresh;
  }

  async listForUser(user: User, kind: UserListKind, page: number): Promise<Page<TicketWithRelations>> {
    const statuses = kind === 'active' ? ACTIVE_STATUSES : CLOSED_STATUSES;
    const { items, total } = await this.tickets.list(
      this.prisma,
      { userId: user.id, statuses },
      page * LIMITS.PAGE_SIZE,
      LIMITS.PAGE_SIZE,
    );
    return { items, total, page, pages: Math.max(1, Math.ceil(total / LIMITS.PAGE_SIZE)) };
  }

  /**
   * Карточка для просмотра. Чужая заявка недоступна обычному пользователю:
   * ответ неотличим от «не найдена», попытка пишется в аудит.
   */
  async getForViewer(viewer: User, number: number): Promise<TicketWithRelations> {
    const ticket = await this.tickets.findByNumber(this.prisma, number);
    if (!ticket) throw new NotFoundError(`ticket ${number}`);
    const isOwner = ticket.userId === viewer.id;
    if (!isOwner && !this.permissions.can(viewer, Permission.ViewAnyTicket)) {
      this.log.warn({ event: 'access.denied', reason: 'foreign_ticket', ticketId: ticket.id }, 'foreign ticket access denied');
      await this.audit.recordStandalone({
        actorId: viewer.id,
        action: AuditAction.AccessDenied,
        entityType: AuditEntity.Ticket,
        entityId: ticket.id,
        metadata: { number },
      });
      throw new NotFoundError(`ticket ${number} not visible to user ${viewer.id}`);
    }
    return ticket;
  }

  /** Фото заявки: доступ по тем же правилам, что и к карточке (владелец или админ). */
  async photosFor(viewer: User, number: number): Promise<string[]> {
    const ticket = await this.getForViewer(viewer, number);
    return this.tickets.attachmentTokens(this.prisma, ticket.id);
  }

  async attachmentsFor(viewer: User, number: number): Promise<{ images: string[]; files: string[] }> {
    const ticket = await this.getForViewer(viewer, number);
    const [images, files] = await Promise.all([
      this.tickets.attachmentTokens(this.prisma, ticket.id),
      this.tickets.fileTokens(this.prisma, ticket.id),
    ]);
    return { images, files };
  }

  async rateQuality(user: User, number: number, rating: number): Promise<TicketWithRelations> {
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new ValidationError('Оценка должна быть от 1 до 5.');
    const ticket = await this.getForViewer(user, number);
    if (ticket.userId !== user.id || ticket.status !== TicketStatus.CLOSED) throw new ConflictError('Оценить можно только свою закрытую заявку.');
    const updated = await this.prisma.ticket.updateMany({ where: { id: ticket.id, qualityRating: null }, data: { qualityRating: rating } });
    if (updated.count !== 1) throw new ConflictError('Заявка уже оценена.');
    await this.audit.recordStandalone({ actorId: user.id, action: AuditAction.TicketStatusChanged, entityType: AuditEntity.Ticket, entityId: ticket.id, metadata: { qualityRating: rating } });
    return this.getForViewer(user, number);
  }

  /** Пользователь видит только комментарии с visibility=USER. */
  userVisibleComments(ticketId: number) {
    return this.comments.list(this.prisma, ticketId, [CommentVisibility.USER]);
  }

  /** Ответ автора на запрос администратора (статус WAITING_USER → IN_PROGRESS). */
  async userReply(user: User, number: number, rawText: string): Promise<TicketWithRelations> {
    const text = parseInput(commentSchema, rawText);
    if (!text.ok) throw new ValidationError(text.error);
    const ticket = await this.getForViewer(user, number);
    if (ticket.userId !== user.id) throw new NotFoundError(`ticket ${number}`);
    if (ticket.status !== TicketStatus.WAITING_USER) throw new ConflictError('Сейчас по заявке не требуется ответ.');

    await inTransaction(this.prisma, async (tx) => {
      const moved = await this.tickets.changeStatusIf(tx, ticket.id, TicketStatus.WAITING_USER, TicketStatus.IN_PROGRESS);
      if (!moved) throw new ConflictError('Статус заявки уже изменился.');
      await this.history.add(tx, ticket.id, TicketStatus.WAITING_USER, TicketStatus.IN_PROGRESS, user.id);
      await this.comments.add(tx, ticket.id, user.id, text.value, CommentVisibility.USER);
      await this.audit.record(tx, {
        actorId: user.id,
        action: AuditAction.TicketCommentCreated,
        entityType: AuditEntity.Ticket,
        entityId: ticket.id,
        metadata: { visibility: CommentVisibility.USER, byAuthor: true },
      });
    });
    const fresh = await this.getForViewer(user, number);
    await this.notifications.notifyAssigneeUserReply(fresh, text.value);
    return fresh;
  }
}

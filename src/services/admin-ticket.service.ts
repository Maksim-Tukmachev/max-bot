import { CommentVisibility, Role, TicketStatus, type PrismaClient, type User } from '@prisma/client';
import { LIMITS } from '../config/constants';
import { AuditAction, AuditEntity } from '../domain/enums';
import { Permission } from '../domain/permissions';
import { IN_WORK_STATUSES, canTransition } from '../domain/ticket-transitions';
import { CommentRepository } from '../repositories/comment.repository';
import { TicketHistoryRepository } from '../repositories/ticket-history.repository';
import { TicketRepository, type ArchiveFilter, type TicketListFilter, type TicketWithRelations } from '../repositories/ticket.repository';
import { UserRepository } from '../repositories/user.repository';
import { DepartmentRepository } from '../repositories/department.repository';
import { commentSchema, parseInput } from '../security/input';
import type { QueueKind } from '../security/callback-data';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../utils/errors';
import type { Logger } from '../utils/logger';
import { inTransaction } from '../utils/prisma';
import type { AuditService } from './audit.service';
import type { NotificationService } from './notification.service';
import type { PermissionService } from './permission.service';
import type { Page } from './ticket.service';

export interface HistoryEntry {
  at: Date;
  text: string;
}

export class AdminTicketService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly tickets: TicketRepository,
    private readonly users: UserRepository,
    private readonly departments: DepartmentRepository,
    private readonly history: TicketHistoryRepository,
    private readonly comments: CommentRepository,
    private readonly audit: AuditService,
    private readonly permissions: PermissionService,
    private readonly notifications: NotificationService,
    private readonly log: Logger,
  ) {}

  async queue(admin: User, kind: QueueKind, page: number): Promise<Page<TicketWithRelations>> {
    await this.permissions.require(admin, Permission.ViewQueue);
    const assignedScopes = admin.role === Role.MANAGER || admin.role === Role.EXECUTOR
      ? await this.departments.staffScopes(this.prisma, admin)
      : [];
    const mine = admin.role === Role.MANAGER
      ? { assignedManagerId: admin.id }
      : admin.role === Role.EXECUTOR
        ? { assignedExecutorId: admin.id }
        : { assignedAdminId: admin.id };
    const scoped = admin.role === Role.MANAGER || admin.role === Role.EXECUTOR ? { departmentScopes: assignedScopes.length ? assignedScopes : [{ departmentId: -1, branchId: -1 }] } : {};
    const filters: Record<QueueKind, TicketListFilter> = {
      new: admin.role === Role.MANAGER
        ? { statuses: [TicketStatus.DISTRIBUTION], departmentScopes: assignedScopes.length ? assignedScopes : [{ departmentId: -1, branchId: -1 }] }
        : admin.role === Role.EXECUTOR
          ? { statuses: [TicketStatus.ASSIGNED], assignedExecutorId: admin.id }
          : { statuses: [TicketStatus.NEW] },
      prog: { ...scoped, statuses: IN_WORK_STATUSES },
      mine: { ...mine, statuses: [...IN_WORK_STATUSES, TicketStatus.RESOLVED] },
      all: scoped,
    };
    const { items, total } = await this.tickets.list(this.prisma, filters[kind], page * LIMITS.PAGE_SIZE, LIMITS.PAGE_SIZE);
    return { items, total, page, pages: Math.max(1, Math.ceil(total / LIMITS.PAGE_SIZE)) };
  }

  async archive(admin: User, filter: ArchiveFilter, page: number): Promise<Page<TicketWithRelations>> {
    await this.permissions.require(admin, Permission.ViewArchive);
    const { items, total } = await this.tickets.listArchive(this.prisma, filter, page * LIMITS.PAGE_SIZE, LIMITS.PAGE_SIZE);
    return { items, total, page, pages: Math.max(1, Math.ceil(total / LIMITS.PAGE_SIZE)) };
  }

  async find(admin: User, number: number): Promise<TicketWithRelations> {
    await this.permissions.require(admin, Permission.ViewAnyTicket);
    const ticket = await this.tickets.findByNumber(this.prisma, number);
    if (!ticket) throw new NotFoundError(`ticket ${number}`);
    return ticket;
  }

  /** Участник текущего этапа заявки или superadmin. */
  private async requireManage(admin: User, ticket: TicketWithRelations): Promise<void> {
    if (ticket.assignedExecutorId === admin.id || ticket.assignedManagerId === admin.id || (admin.role === Role.SUPERADMIN && admin.isActive)) return;
    this.log.warn({ event: 'access.denied', reason: 'not_assignee', ticketId: ticket.id }, 'not the assignee');
    await this.audit.recordStandalone({
      actorId: admin.id,
      action: AuditAction.AccessDenied,
      entityType: AuditEntity.Ticket,
      entityId: ticket.id,
      metadata: { reason: 'not_assignee' },
    });
    throw new ForbiddenError(`admin ${admin.id} is not assignee of ticket ${ticket.id}`);
  }

  /**
   * Конкурентное принятие. Условный UPDATE в одной транзакции с историей и аудитом:
   * побеждает ровно один администратор, остальные получают ConflictError.
   */
  async accept(admin: User, number: number): Promise<TicketWithRelations> {
    await this.permissions.require(admin, Permission.AcceptTicket);
    const ticket = await this.find(admin, number);

    await inTransaction(this.prisma, async (tx) => {
      const won = await this.tickets.acceptIfFree(tx, ticket.id, admin.id);
      if (!won) throw new ConflictError('Заявку уже приняли в работу.');
      await this.history.add(tx, ticket.id, TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS, admin.id);
      await this.audit.record(tx, {
        actorId: admin.id,
        action: AuditAction.TicketAccepted,
        entityType: AuditEntity.Ticket,
        entityId: ticket.id,
        metadata: { number },
      });
    });
    this.log.info({ event: 'ticket.accepted', ticketId: ticket.id, number, adminId: admin.id }, 'ticket accepted');
    const fresh = await this.find(admin, number);
    await this.notifications.notifyUserStatus(fresh, TicketStatus.IN_PROGRESS);
    return fresh;
  }

  async listDepartments(admin: User, number?: number) {
    await this.permissions.require(admin, Permission.RouteTicket);
    if (!number) return this.departments.listActive(this.prisma);
    const ticket = await this.find(admin, number);
    return this.departments.listActiveForBranch(this.prisma, ticket.branchId);
  }

  async listManagers(admin: User, departmentId: number, number?: number) {
    await this.permissions.require(admin, Permission.RouteTicket);
    if (!(await this.departments.findActiveById(this.prisma, departmentId))) throw new ValidationError('Подразделение недоступно.');
    const ticket = number ? await this.find(admin, number) : null;
    return this.departments.listManagers(this.prisma, departmentId, ticket?.branchId);
  }

  async route(admin: User, number: number, departmentId: number, managerId: number): Promise<TicketWithRelations> {
    await this.permissions.require(admin, Permission.RouteTicket);
    const ticket = await this.find(admin, number);
    const department = await this.departments.findActiveById(this.prisma, departmentId);
    const manager = managerId > 0 ? await this.users.findById(this.prisma, managerId) : null;
    if (!department || !(await this.departments.isAvailableAtBranch(this.prisma, departmentId, ticket.branchId))) throw new ValidationError('Подразделение недоступно на этой площадке.');
    if (admin.role === Role.MANAGER) {
      const participatingIds = ticket.participatingDepartments.map((item) => item.departmentId);
      if (ticket.departmentId && !participatingIds.includes(ticket.departmentId)) participatingIds.push(ticket.departmentId);
      let participates = false;
      for (const participatingDepartmentId of participatingIds) {
        if (await this.departments.isStaffMember(this.prisma, admin, participatingDepartmentId, ticket.branchId)) { participates = true; break; }
      }
      if (!participates) throw new ForbiddenError('Передавать заявку может руководитель участвующего подразделения.');
    }
    if (managerId > 0 && (!manager || !manager.isActive || manager.role !== Role.MANAGER || !(await this.departments.isStaffMember(this.prisma, manager, department.id, ticket.branchId)))) {
      throw new ValidationError('Руководитель подразделения недоступен.');
    }
    await inTransaction(this.prisma, async (tx) => {
      if (!(await this.tickets.transferToDepartment(tx, ticket.id, ticket.branchId, department.id, manager?.id ?? null))) throw new ConflictError('Закрытую или отклонённую заявку передать нельзя.');
      await this.history.add(tx, ticket.id, ticket.status, TicketStatus.DISTRIBUTION, admin.id);
      await this.audit.record(tx, { actorId: admin.id, action: AuditAction.TicketTransferred, entityType: AuditEntity.Ticket, entityId: ticket.id, metadata: { fromDepartmentId: ticket.departmentId, departmentId, managerId } });
    });
    const fresh = await this.find(admin, number);
    if (manager) await this.notifications.notifyWorkflowAssignment(fresh, manager, `🧭 Вам направлена заявка #${number}`);
    else await this.notifications.notifyDepartmentManagers(fresh);
    return fresh;
  }

  async listExecutors(manager: User, number: number) {
    await this.permissions.require(manager, Permission.AssignExecutor);
    const ticket = await this.find(manager, number);
    if (manager.role !== Role.SUPERADMIN && (manager.role !== Role.MANAGER || !ticket.departmentId || !(await this.departments.isStaffMember(this.prisma, manager, ticket.departmentId, ticket.branchId)))) throw new ForbiddenError('Заявка относится к другому подразделению или площадке.');
    if (!ticket.departmentId) throw new ConflictError('Подразделение ещё не назначено.');
    return this.departments.listExecutors(this.prisma, ticket.departmentId, ticket.branchId);
  }

  async assignExecutor(manager: User, number: number, executorId: number, deadlineHours: number): Promise<TicketWithRelations> {
    await this.permissions.require(manager, Permission.AssignExecutor);
    const ticket = await this.find(manager, number);
    if (manager.role !== Role.SUPERADMIN && (manager.role !== Role.MANAGER || !ticket.departmentId || !(await this.departments.isStaffMember(this.prisma, manager, ticket.departmentId, ticket.branchId)))) throw new ForbiddenError('Заявка относится к другому подразделению или площадке.');
    const executor = await this.users.findById(this.prisma, executorId);
    if (!executor || !executor.isActive || executor.role !== Role.EXECUTOR || !ticket.departmentId || !(await this.departments.isStaffMember(this.prisma, executor, ticket.departmentId, ticket.branchId))) throw new ValidationError('Исполнитель недоступен на этой площадке.');
    if (![24, 72, 168].includes(deadlineHours)) throw new ValidationError('Недопустимый срок выполнения.');
    const dueAt = new Date(Date.now() + deadlineHours * 3_600_000);
    await inTransaction(this.prisma, async (tx) => {
      if (!ticket.departmentId || !(await this.tickets.assignExecutorIfRouted(tx, ticket.id, ticket.departmentId, manager.id, executor.id, dueAt))) throw new ConflictError('Заявку уже назначил другой руководитель.');
      await this.history.add(tx, ticket.id, TicketStatus.DISTRIBUTION, TicketStatus.ASSIGNED, manager.id);
      await this.audit.record(tx, { actorId: manager.id, action: AuditAction.TicketTransferred, entityType: AuditEntity.Ticket, entityId: ticket.id, metadata: { executorId, dueAt, deadlineHours } });
    });
    const fresh = await this.find(manager, number);
    await this.notifications.notifyWorkflowAssignment(fresh, executor, `👷 Вам назначена заявка #${number}`);
    return fresh;
  }

  async changeStatus(admin: User, number: number, to: TicketStatus): Promise<TicketWithRelations> {
    await this.permissions.require(admin, Permission.ChangeStatus);
    const ticket = await this.find(admin, number);
    const canRejectUnassigned = to === TicketStatus.REJECTED && (
      (ticket.status === TicketStatus.NEW && (admin.role === Role.ADMIN || admin.role === Role.SUPERADMIN))
      || (ticket.status === TicketStatus.DISTRIBUTION && admin.role === Role.MANAGER && ticket.departmentId === admin.departmentId)
    );
    if (!canRejectUnassigned) await this.requireManage(admin, ticket);
    if (admin.role !== Role.SUPERADMIN) {
      const executorStatuses: TicketStatus[] = [TicketStatus.IN_PROGRESS, TicketStatus.WAITING_USER, TicketStatus.POSTPONED, TicketStatus.REVISION];
      const managerStatuses: TicketStatus[] = [TicketStatus.QUALITY_CHECK, TicketStatus.RESOLVED];
      if (executorStatuses.includes(ticket.status) && ticket.assignedExecutorId !== admin.id) throw new ForbiddenError('Статус может менять только исполнитель.');
      if (managerStatuses.includes(ticket.status) && ticket.assignedManagerId !== admin.id) throw new ForbiddenError('Проверку выполняет руководитель подразделения.');
    }
    if (!canTransition(ticket.status, to)) throw new ConflictError('Такой переход статуса недопустим.');

    await inTransaction(this.prisma, async (tx) => {
      const changed = await this.tickets.changeStatusIf(tx, ticket.id, ticket.status, to);
      if (!changed) throw new ConflictError('Статус заявки уже изменился. Обновите карточку.');
      await this.history.add(tx, ticket.id, ticket.status, to, admin.id);
      await this.audit.record(tx, {
        actorId: admin.id,
        action: AuditAction.TicketStatusChanged,
        entityType: AuditEntity.Ticket,
        entityId: ticket.id,
        metadata: { from: ticket.status, to },
      });
      if (to === TicketStatus.CLOSED) {
        await this.audit.record(tx, {
          actorId: admin.id,
          action: AuditAction.TicketClosed,
          entityType: AuditEntity.Ticket,
          entityId: ticket.id,
        });
      }
    });
    this.log.info({ event: 'ticket.status_changed', ticketId: ticket.id, number, adminId: admin.id, from: ticket.status, to }, 'ticket status changed');
    const fresh = await this.find(admin, number);
    await this.notifications.notifyUserStatus(fresh, to);
    return fresh;
  }

  async approveQuality(manager: User, number: number, rating: number): Promise<TicketWithRelations> {
    await this.permissions.require(manager, Permission.ReviewTicket);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new ValidationError('Оценка должна быть от 1 до 5.');
    const ticket = await this.find(manager, number);
    if (manager.role !== Role.SUPERADMIN && ticket.assignedManagerId !== manager.id) throw new ForbiddenError('Проверку выполняет назначенный руководитель.');
    if (ticket.status !== TicketStatus.QUALITY_CHECK) throw new ConflictError('Заявка сейчас не находится на проверке.');
    await inTransaction(this.prisma, async (tx) => {
      const changed = await tx.ticket.updateMany({
        where: { id: ticket.id, status: TicketStatus.QUALITY_CHECK },
        data: { status: TicketStatus.CLOSED, resolvedAt: new Date(), closedAt: new Date(), managerRating: rating },
      });
      if (changed.count !== 1) throw new ConflictError('Статус заявки уже изменился.');
      await this.history.add(tx, ticket.id, TicketStatus.QUALITY_CHECK, TicketStatus.CLOSED, manager.id);
      await this.audit.record(tx, { actorId: manager.id, action: AuditAction.TicketClosed, entityType: AuditEntity.Ticket, entityId: ticket.id, metadata: { from: TicketStatus.QUALITY_CHECK, managerRating: rating } });
    });
    const fresh = await this.find(manager, number);
    await this.notifications.notifyUserStatus(fresh, TicketStatus.CLOSED);
    return fresh;
  }

  async addComment(admin: User, number: number, rawText: string, visibility: CommentVisibility): Promise<TicketWithRelations> {
    await this.permissions.require(admin, Permission.CommentTicket);
    const text = parseInput(commentSchema, rawText);
    if (!text.ok) throw new ValidationError(text.error);
    const ticket = await this.find(admin, number);

    await inTransaction(this.prisma, async (tx) => {
      await this.comments.add(tx, ticket.id, admin.id, text.value, visibility);
      await this.audit.record(tx, {
        actorId: admin.id,
        action: AuditAction.TicketCommentCreated,
        entityType: AuditEntity.Ticket,
        entityId: ticket.id,
        metadata: { visibility },
      });
    });
    this.log.info({ event: 'ticket.comment_added', ticketId: ticket.id, number, adminId: admin.id, visibility }, 'ticket comment added');
    if (visibility === CommentVisibility.USER) await this.notifications.notifyUserComment(ticket, admin, text.value);
    return ticket;
  }

  async transfer(admin: User, number: number, toAdminId: number): Promise<TicketWithRelations> {
    await this.permissions.require(admin, Permission.TransferTicket);
    const ticket = await this.find(admin, number);
    await this.requireManage(admin, ticket);
    if (toAdminId === ticket.assignedAdminId) throw new ConflictError('Заявка уже назначена на этого администратора.');
    const target = await this.users.findById(this.prisma, toAdminId);
    if (!target || !target.isActive || (target.role !== Role.ADMIN && target.role !== Role.SUPERADMIN)) {
      throw new ValidationError('Администратор недоступен.');
    }

    await inTransaction(this.prisma, async (tx) => {
      const moved = await this.tickets.reassignIf(tx, ticket.id, ticket.assignedAdminId, target.id);
      if (!moved) throw new ConflictError('Заявка изменилась. Обновите карточку.');
      await this.audit.record(tx, {
        actorId: admin.id,
        action: AuditAction.TicketTransferred,
        entityType: AuditEntity.Ticket,
        entityId: ticket.id,
        metadata: { fromAdminId: ticket.assignedAdminId, toAdminId: target.id, toName: target.displayName },
      });
    });
    this.log.info({ event: 'ticket.transferred', ticketId: ticket.id, number, adminId: admin.id, toAdminId: target.id }, 'ticket transferred');
    const fresh = await this.find(admin, number);
    await this.notifications.notifyTransfer(fresh, target, admin);
    return fresh;
  }

  /** История: смены статусов, передачи и комментарии в хронологическом порядке. */
  async historyOf(admin: User, number: number): Promise<HistoryEntry[]> {
    const ticket = await this.find(admin, number);
    const [statuses, transfers, comments] = await Promise.all([
      this.history.list(this.prisma, ticket.id),
      this.audit.listForEntity(AuditEntity.Ticket, ticket.id, [AuditAction.TicketTransferred]),
      this.comments.list(this.prisma, ticket.id, [CommentVisibility.INTERNAL, CommentVisibility.USER]),
    ]);
    const entries: HistoryEntry[] = [
      ...statuses.map((h) => ({
        at: h.createdAt,
        text: h.oldStatus ? `${h.oldStatus} → ${h.newStatus} (${h.changer.displayName})` : `создана (${h.changer.displayName})`,
      })),
      ...transfers.map((a) => {
        const meta = (a.metadata ?? {}) as { toName?: string };
        return { at: a.createdAt, text: `передана → ${meta.toName ?? '?'} (${a.actor?.displayName ?? 'система'})` };
      }),
      ...comments.map((c) => ({
        at: c.createdAt,
        text: `комментарий [${c.visibility === CommentVisibility.INTERNAL ? 'внутр.' : 'польз.'}] ${c.author.displayName}: ${c.text}`,
      })),
    ];
    return entries.sort((a, b) => a.at.getTime() - b.at.getTime());
  }
}

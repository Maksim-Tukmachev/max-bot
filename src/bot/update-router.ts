import { SessionState, type User } from '@prisma/client';
import { isAdminRole } from '../domain/permissions';
import { MSG } from '../messages/common.messages';
import { parseCallback, type CallbackAction } from '../security/callback-data';
import type { PermissionService } from '../services/permission.service';
import type { SessionService } from '../services/session.service';
import type { AdminHandler } from '../handlers/admin.handler';
import type { ArchiveHandler } from '../handlers/archive.handler';
import type { StatsHandler } from '../handlers/stats.handler';
import type { SuperHandler } from '../handlers/super.handler';
import type { UserHandler } from '../handlers/user.handler';
import { AppError, ForbiddenError, GENERIC_ERROR_MESSAGE } from '../utils/errors';
import type { FileRef, PhotoRef } from '../security/input';
import { addLogContext } from '../utils/log-context';
import type { Logger } from '../utils/logger';
import type { Responder } from './types';
import { Permission } from '../domain/permissions';

const KNOWN_COMMANDS = new Set(['/start', '/menu', '/myid', '/activate', '/staff', '/departments']);

/** В лог попадает только имя известной команды — тексты пользователей и аргументы (коды) не логируются. */
function commandContext(rawText: string): { input: 'command' | 'text'; action?: string } {
  const text = rawText.trim();
  if (!text.startsWith('/')) return { input: 'text' };
  const name = (text.split(/\s+/)[0] ?? '').toLowerCase();
  return { input: 'command', action: KNOWN_COMMANDS.has(name) ? name : 'unknown' };
}

export type Incoming =
  | { kind: 'start'; user: User }
  | { kind: 'text'; user: User; text: string; images?: PhotoRef[]; files?: FileRef[]; hasOtherMedia?: boolean }
  | { kind: 'callback'; user: User; payload: string | undefined };

export interface HandleResult {
  /** Сообщение пользователя содержит секрет (код активации) и должно быть удалено. */
  deleteSourceMessage: boolean;
  /** Итог для логов: ok — штатно, app_error — ожидаемая ошибка (права, валидация), error — внутренняя. */
  outcome: 'ok' | 'app_error' | 'error';
}

export class UpdateRouter {
  constructor(
    private readonly users: UserHandler,
    private readonly admin: AdminHandler,
    private readonly superH: SuperHandler,
    private readonly stats: StatsHandler,
    private readonly archive: ArchiveHandler,
    private readonly sessions: SessionService,
    private readonly permissions: PermissionService,
    private readonly log: Logger,
  ) {}

  async handle(incoming: Incoming, res: Responder): Promise<HandleResult> {
    const result: HandleResult = { deleteSourceMessage: false, outcome: 'ok' };
    try {
      switch (incoming.kind) {
        case 'start':
          addLogContext({ input: 'start' });
          await this.users.showMenu(incoming.user, res);
          break;
        case 'callback': {
          const action = parseCallback(incoming.payload);
          addLogContext({ input: 'callback', action: action?.type ?? 'invalid' });
          await this.onCallback(incoming.user, action, res);
          break;
        }
        case 'text':
          addLogContext(commandContext(incoming.text));
          result.deleteSourceMessage = await this.onText(incoming.user, incoming.text, incoming.images ?? [], incoming.files ?? [], Boolean(incoming.hasOtherMedia), res);
          break;
      }
    } catch (err) {
      if (err instanceof AppError) {
        result.outcome = 'app_error';
        this.log.warn({ event: 'update.app_error', error: err.name, detail: err.message }, 'handled app error');
        await res.notify(err.userMessage);
      } else {
        result.outcome = 'error';
        this.log.error({ event: 'update.unhandled_error', err }, 'unhandled error in router');
        await res.notify(GENERIC_ERROR_MESSAGE);
      }
    }
    return result;
  }

  /** Требует роль администратора на уровне роутера; детальные права проверяют сервисы. */
  private async guardAdmin(user: User): Promise<boolean> {
    if (isAdminRole(user.role) && user.isActive) return true;
    await this.permissions.require(user, Permission.ViewQueue, { via: 'callback' });
    return false;
  }

  private async onCallback(user: User, action: CallbackAction | null, res: Responder): Promise<void> {
    if (!action) return res.notify(MSG.invalidAction);
    switch (action.type) {
      case 'menu':
        return this.users.showMenu(user, res);
      case 'user_new':
        return this.users.startCreate(user, res);
      case 'user_category':
        return this.users.selectCategory(user, action.categoryId, res);
      case 'user_branch':
        return this.users.selectBranch(user, action.branchId, res);
      case 'user_department':
        return this.users.toggleDepartment(user, action.departmentId, res);
      case 'user_departments_done':
        return this.users.confirmDepartments(user, res);
      case 'user_send':
        return this.users.send(user, res);
      case 'user_edit':
        return this.users.edit(user, res);
      case 'user_cancel':
        return this.users.cancel(user, res);
      case 'user_list':
        return this.users.list(user, action.kind, action.page, res);
      case 'ticket_open':
        // Сохраняем «спокойный» черновик (например, поисковый запрос архива); сбрасываем только ожидание ввода.
        if ((await this.sessions.get(user)).state !== SessionState.IDLE) await this.sessions.reset(user);
        return isAdminRole(user.role) ? this.admin.open(user, action.number, res) : this.users.openOwnTicket(user, action.number, res);
      case 'ticket_reply':
        return this.users.startReply(user, action.number, res);
      case 'ticket_photos':
        return this.users.showPhotos(user, action.number, res);
      case 'super_audit':
        return this.superH.audit(user, action.category, action.page, res);
      case 'super_admins':
        return this.superH.admins(user, res);
      case 'super_code':
        return this.superH.createCode(user, res);
      case 'super_disable':
        return this.superH.disable(user, action.adminId, res);
      case 'super_manage':
        return this.superH.manage(user, res);
      case 'super_staff_role':
        return this.superH.pickStaffDepartment(user, action.role, res);
      case 'super_staff_department':
        return this.superH.pickStaffBranch(user, action.role, action.departmentId, res);
      case 'super_staff_branch':
        return this.superH.askStaffId(user, action.role, action.departmentId, action.branchId, res);
      case 'super_staff_disable':
        return this.superH.disableStaff(user, action.userId, res);
      default:
        break;
    }
    // Всё остальное — административные действия.
    if (!(await this.guardAdmin(user))) throw new ForbiddenError(`non-admin callback ${action.type}`);
    switch (action.type) {
      case 'admin_queue':
        return this.admin.queue(user, action.kind, action.page, res);
      case 'admin_find':
        return this.admin.startFind(user, res);
      case 'admin_stats_menu':
        return this.stats.menu(user, res);
      case 'admin_stats':
        return this.stats.show(user, action.view, action.idx, res);
      case 'admin_archive':
        return this.archive.show(user, action.period, action.branchId, action.page, action.useQuery, res);
      case 'admin_archive_branches':
        return this.archive.pickBranch(user, action.period, action.useQuery, res);
      case 'admin_archive_search':
        return this.archive.startSearch(user, action.period, action.branchId, res);
      case 'admin_accept':
        return this.admin.accept(user, action.number, res);
      case 'admin_route_menu':
        return this.admin.routeMenu(user, action.number, res);
      case 'admin_route_department':
        return this.admin.routeDepartment(user, action.number, action.departmentId, res);
      case 'admin_route_manager':
        return this.admin.routeManager(user, action.number, action.departmentId, action.managerId, res);
      case 'admin_assign_menu':
        return this.admin.assignMenu(user, action.number, res);
      case 'admin_assign_executor':
        return this.admin.assignExecutor(user, action.number, action.executorId, res);
      case 'admin_assign_deadline':
        return this.admin.assignDeadline(user, action.number, action.executorId, action.hours, res);
      case 'admin_status_menu':
        return this.admin.statusMenu(user, action.number, res);
      case 'admin_status_set':
        return this.admin.setStatus(user, action.number, action.status, res);
      case 'admin_review_rate':
        return this.admin.reviewRate(user, action.number, action.rating, res);
      case 'admin_comment_menu':
        return this.admin.commentMenu(user, action.number, res);
      case 'admin_comment_start':
        return this.admin.commentStart(user, action.number, action.kind, res);
      case 'admin_transfer_menu':
        return this.admin.transferMenu(user, action.number, res);
      case 'admin_transfer_to':
        return this.admin.transferTo(user, action.number, action.adminId, res);
      case 'admin_history':
        return this.admin.history(user, action.number, res);
      default:
        return res.notify(MSG.invalidAction);
    }
  }

  private async onText(user: User, rawText: string, images: PhotoRef[], files: FileRef[], hasOtherMedia: boolean, res: Responder): Promise<boolean> {
    const text = rawText.trim();
    if (text.startsWith('/')) {
      const [command = '', ...rest] = text.split(/\s+/);
      switch (command.toLowerCase()) {
        case '/activate':
          return this.superH.activate(user, rest.join(''), res);
        case '/staff':
          await this.superH.addStaff(user, rest, res);
          return false;
        case '/departments':
          await this.superH.departments(user, res);
          return false;
        default:
          await this.users.showMenu(user, res);
          return false;
      }
    }

    const session = await this.sessions.get(user);
    if (session.state === SessionState.ENTER_STAFF_ID) {
      await this.superH.onStaffId(user, text, res);
      return false;
    }
    const { ticketNumber, commentKind } = session.draft;
    if (session.state === SessionState.ENTER_COMMENT && ticketNumber) {
      if (commentKind) {
        if (!(await this.guardAdmin(user))) return false;
        await this.admin.onCommentText(user, ticketNumber, commentKind, text, res);
      } else {
        await this.users.onReplyText(user, ticketNumber, text, res);
      }
      return false;
    }
    if (session.state === SessionState.ENTER_ARCHIVE_QUERY) {
      if (!(await this.guardAdmin(user))) return false;
      await this.archive.onSearchText(user, text, res);
      return false;
    }
    if (session.state === SessionState.ENTER_TICKET_NUMBER) {
      if (!(await this.guardAdmin(user))) return false;
      await this.admin.onFindText(user, text, res);
      return false;
    }
    if (!(await this.users.onText(user, text, images, files, hasOtherMedia, res))) {
      await this.users.showMenu(user, res);
    }
    return false;
  }
}

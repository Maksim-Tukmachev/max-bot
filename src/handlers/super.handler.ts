import { Role, type User } from '@prisma/client';
import { LIMITS } from '../config/constants';
import { mainMenuKeyboard } from '../keyboards/menu.keyboard';
import { MSG } from '../messages/common.messages';
import { cb } from '../security/callback-data';
import { activationCodeSchema, parseInput } from '../security/input';
import type { ActivationService } from '../services/activation.service';
import type { AuditViewService } from '../services/audit-view.service';
import type { UserService } from '../services/user.service';
import { auditPageText } from '../messages/audit.messages';
import type { AuditCategoryCode } from '../security/callback-data';
import type { Responder } from '../bot/types';
import type { SessionService } from '../services/session.service';
import { SessionState } from '@prisma/client';

export class SuperHandler {
  constructor(
    private readonly users: UserService,
    private readonly activation: ActivationService,
    private readonly auditView: AuditViewService,
    private readonly sessions: SessionService,
  ) {}

  async admins(actor: User, res: Responder): Promise<void> {
    const list = await this.users.listAdmins(actor);
    await res.show({
      text: ['Администраторы:', ...list.map((a) => `• ${a.displayName} — ${a.role}${a.isActive ? '' : ' (отключён)'}`)].join('\n'),
      keyboard: [
        ...list.filter((a) => a.role === 'ADMIN' && a.isActive).map((a) => [{ text: `🚫 Отключить: ${a.displayName}`, payload: cb.superDisable(a.id) }]),
        [{ text: '⬅️ В меню', payload: cb.menu }],
      ],
    });
  }

  async audit(actor: User, code: AuditCategoryCode, pageNo: number, res: Responder): Promise<void> {
    const category = { a: 'all', d: 'denied', m: 'admins', t: 'tickets' } as const;
    const cat = category[code];
    const page = await this.auditView.page(actor, cat, pageNo);
    const nav = [];
    if (page.page > 0) nav.push({ text: '◀️ Назад', payload: cb.superAudit(code, page.page - 1) });
    if (page.page + 1 < page.pages) nav.push({ text: 'Вперёд ▶️', payload: cb.superAudit(code, page.page + 1) });
    const filters = (['a', 'd', 'm', 't'] as const).map((c) => ({
      text: `${c === code ? '● ' : ''}${{ a: 'Все', d: 'Отказы', m: 'Админы', t: 'Заявки' }[c]}`,
      payload: cb.superAudit(c, 0),
    }));
    await res.show({
      text: auditPageText(cat, page),
      keyboard: [...(nav.length ? [nav] : []), filters, [{ text: '⬅️ В меню', payload: cb.menu }]],
    });
  }

  async disable(actor: User, adminId: number, res: Responder): Promise<void> {
    await this.users.disableAdmin(actor, adminId);
    await this.admins(actor, res);
  }

  async createCode(actor: User, res: Responder): Promise<void> {
    const { code } = await this.activation.createCode(actor);
    await res.show({ text: MSG.codeCreated(code, LIMITS.ACTIVATION_CODE_TTL_HOURS), keyboard: [[{ text: '⬅️ В меню', payload: cb.menu }]] });
  }

  async addStaff(actor: User, args: string[], res: Responder): Promise<void> {
    const [rawId, rawRole, rawDepartment, rawBranch] = args;
    const role = rawRole?.toLowerCase() === 'manager' ? Role.MANAGER : rawRole?.toLowerCase() === 'executor' ? Role.EXECUTOR : null;
    let maxUserId: bigint;
    try { maxUserId = BigInt(rawId ?? ''); } catch { maxUserId = 0n; }
    const departmentId = Number(rawDepartment);
    const branchId = rawBranch && rawBranch.toLowerCase() !== 'all' ? Number(rawBranch) : undefined;
    if (maxUserId <= 0n || !role || !Number.isSafeInteger(departmentId) || departmentId <= 0 || (branchId !== undefined && (!Number.isSafeInteger(branchId) || branchId <= 0))) {
      await res.show({ text: 'Использование: /staff MAX_ID manager|executor ID_ПОДРАЗДЕЛЕНИЯ [ID_ПЛОЩАДКИ|all]' });
      return;
    }
    const updated = await this.users.assignStaff(actor, maxUserId, role, departmentId, branchId);
    await res.show({ text: `✅ ${updated.displayName}: роль ${role === Role.MANAGER ? 'руководитель' : 'исполнитель'} назначена.` });
  }

  async departments(actor: User, res: Responder): Promise<void> {
    const list = await this.users.listDepartmentsForStaff(actor);
    const branches = await this.users.listBranchesForStaff(actor);
    await res.show({ text: ['Подразделения:', ...list.map((d) => `${d.id} — ${d.name}`), '', 'Площадки:', ...branches.map((b) => `${b.id} — ${b.name}`), '', 'Добавление на все площадки: /staff MAX_ID manager|executor ID_ОТДЕЛА all', 'На одну площадку: /staff MAX_ID manager|executor ID_ОТДЕЛА ID_ПЛОЩАДКИ'].join('\n') });
  }

  async manage(actor: User, res: Responder): Promise<void> {
    const staff = await this.users.listStaff(actor);
    const lines = staff.length
      ? staff.map((u) => {
          const assignments = u.staffAssignments.length
            ? u.staffAssignments.map((item) => `${item.department.name} / ${item.branch.name}`).join('; ')
            : u.department?.name ?? 'без отдела';
          return `• ${u.role === Role.MANAGER ? 'Руководитель' : 'Исполнитель'}: ${u.displayName} — ${assignments}`;
        })
      : ['Сотрудники ещё не назначены.'];
    await res.show({
      text: ['⚙️ Центр управления', '', ...lines].join('\n'),
      keyboard: [
        [{ text: '➕ Руководитель', payload: cb.superStaffRole('MANAGER') }, { text: '➕ Исполнитель', payload: cb.superStaffRole('EXECUTOR') }],
        [{ text: '🛡 Администраторы', payload: cb.superAdmins }, { text: '🔑 Код администратора', payload: cb.superCode }],
        ...staff.filter((u) => u.isActive).map((u) => [{ text: `🚫 Снять роль: ${u.displayName}`, payload: cb.superStaffDisable(u.id) }]),
        [{ text: '⬅️ В меню', payload: cb.menu }],
      ],
    });
  }

  async pickStaffDepartment(actor: User, role: 'MANAGER' | 'EXECUTOR', res: Responder): Promise<void> {
    const departments = await this.users.listDepartmentsForStaff(actor);
    await res.show({
      text: `Куда добавить ${role === 'MANAGER' ? 'руководителя' : 'исполнителя'}?`,
      keyboard: [...departments.map((d) => [{ text: d.name, payload: cb.superStaffDepartment(role, d.id) }]), [{ text: '⬅️ Назад', payload: cb.superManage }]],
    });
  }

  async pickStaffBranch(actor: User, role: 'MANAGER' | 'EXECUTOR', departmentId: number, res: Responder): Promise<void> {
    const branches = await this.users.listBranchesForStaff(actor);
    await res.show({
      text: 'На каких площадках будет работать сотрудник?',
      keyboard: [
        [{ text: 'Все три площадки', payload: cb.superStaffBranch(role, departmentId, 0) }],
        ...branches.map((branch) => [{ text: branch.name, payload: cb.superStaffBranch(role, departmentId, branch.id) }]),
        [{ text: '⬅️ Назад', payload: cb.superStaffRole(role) }],
      ],
    });
  }

  async askStaffId(actor: User, role: 'MANAGER' | 'EXECUTOR', departmentId: number, branchId: number, res: Responder): Promise<void> {
    await this.sessions.set(actor, SessionState.ENTER_STAFF_ID, { staffRole: role, staffDepartmentId: departmentId, staffBranchId: branchId });
    await res.show({ text: 'Отправьте MAX ID сотрудника. Он должен предварительно открыть бота и нажать /start.', keyboard: [[{ text: '✖️ Отмена', payload: cb.superManage }]] });
  }

  async onStaffId(actor: User, raw: string, res: Responder): Promise<void> {
    const session = await this.sessions.get(actor);
    const maxUserId = /^\d+$/.test(raw) ? BigInt(raw) : 0n;
    if (session.state !== SessionState.ENTER_STAFF_ID || !session.draft.staffRole || !session.draft.staffDepartmentId || maxUserId <= 0n) {
      await res.notify('Нужен числовой MAX ID.');
      return;
    }
    await this.users.assignStaff(actor, maxUserId, session.draft.staffRole, session.draft.staffDepartmentId, session.draft.staffBranchId || undefined);
    await this.sessions.reset(actor);
    await this.manage(actor, res);
  }

  async disableStaff(actor: User, userId: number, res: Responder): Promise<void> {
    await this.users.disableStaff(actor, userId);
    await this.manage(actor, res);
  }

  /** `/activate КОД`. Возвращает true, если сообщение с кодом стоит удалить. */
  async activate(user: User, rawCode: string, res: Responder): Promise<boolean> {
    if (!rawCode) {
      await res.show({ text: MSG.activateUsage });
      return false;
    }
    const code = parseInput(activationCodeSchema, rawCode);
    if (!code.ok) {
      await res.show({ text: code.error });
      return true;
    }
    const updated = await this.activation.activate(user, code.value);
    await res.show({ text: MSG.activated, keyboard: mainMenuKeyboard(updated) });
    return true;
  }
}

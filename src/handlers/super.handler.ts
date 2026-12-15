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

export class SuperHandler {
  constructor(
    private readonly users: UserService,
    private readonly activation: ActivationService,
    private readonly auditView: AuditViewService,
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
    const [rawId, rawRole, rawDepartment] = args;
    const role = rawRole?.toLowerCase() === 'manager' ? Role.MANAGER : rawRole?.toLowerCase() === 'executor' ? Role.EXECUTOR : null;
    let maxUserId: bigint;
    try { maxUserId = BigInt(rawId ?? ''); } catch { maxUserId = 0n; }
    const departmentId = Number(rawDepartment);
    if (maxUserId <= 0n || !role || !Number.isSafeInteger(departmentId) || departmentId <= 0) {
      await res.show({ text: 'Использование: /staff MAX_ID manager|executor ID_ПОДРАЗДЕЛЕНИЯ' });
      return;
    }
    const updated = await this.users.assignStaff(actor, maxUserId, role, departmentId);
    await res.show({ text: `✅ ${updated.displayName}: роль ${role === Role.MANAGER ? 'руководитель' : 'исполнитель'} назначена.` });
  }

  async departments(actor: User, res: Responder): Promise<void> {
    const list = await this.users.listDepartmentsForStaff(actor);
    await res.show({ text: ['Подразделения:', ...list.map((d) => `${d.id} — ${d.name}`), '', 'Добавление: /staff MAX_ID manager|executor ID'].join('\n') });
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

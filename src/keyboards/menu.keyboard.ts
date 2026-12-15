import { Role, type User } from '@prisma/client';
import { isAdminRole } from '../domain/permissions';
import { cb } from '../security/callback-data';
import type { KeyboardDef } from '../types/messenger';

export function mainMenuKeyboard(user: User): KeyboardDef {
  const rows: KeyboardDef = [
    [{ text: '📝 Создать заявку', payload: cb.userNew }],
    [
      { text: '📂 Мои активные', payload: cb.userList('active') },
      { text: '🗄 Закрытые', payload: cb.userList('closed') },
    ],
  ];
  if (user.role === Role.MANAGER) {
    rows.push(
      [{ text: '📥 Новые заявки отдела', payload: cb.adminQueue('new') }],
      [{ text: '🔧 Работа отдела', payload: cb.adminQueue('prog') }, { text: '👤 Назначенные мной', payload: cb.adminQueue('mine') }],
      [{ text: '🔎 Найти заявку', payload: cb.adminFind }, { text: '📊 Отчёт отдела', payload: cb.adminStatsMenu }],
    );
  } else if (user.role === Role.EXECUTOR) {
    rows.push(
      [{ text: '📥 Назначено мне', payload: cb.adminQueue('new') }, { text: '🔧 Моя работа', payload: cb.adminQueue('mine') }],
      [{ text: '🔎 Найти заявку', payload: cb.adminFind }],
    );
  } else if (user.role === Role.ADMIN || user.role === Role.SUPERADMIN) {
    rows.push(
      [{ text: '📋 Контроль всех заявок', payload: cb.adminQueue('all') }],
      [
        { text: '🔎 Найти заявку', payload: cb.adminFind },
        { text: '🗄 Архив заявок', payload: cb.adminArchive('m') },
      ],
      [{ text: '📊 Статистика', payload: cb.adminStatsMenu }],
    );
  }
  if (user.role === Role.SUPERADMIN) {
    rows.push([{ text: '⚙️ Центр управления', payload: cb.superManage }]);
    rows.push([{ text: '📜 Журнал действий', payload: cb.superAudit('a', 0) }]);
  }
  return rows;
}

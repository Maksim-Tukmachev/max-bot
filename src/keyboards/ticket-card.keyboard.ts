import { Role, TicketStatus, type User } from '@prisma/client';
import { allowedTransitions } from '../domain/ticket-transitions';
import { cb } from '../security/callback-data';
import type { TicketWithRelations } from '../repositories/ticket.repository';
import type { KeyboardDef } from '../types/messenger';
import { STATUS_LABEL } from '../messages/ticket.messages';

const HOME = { text: '⬅️ В меню', payload: cb.menu };

export function userTicketKeyboardFor(t: TicketWithRelations): KeyboardDef {
  const rows: KeyboardDef = [];
  if (t._count.attachments > 0) rows.push([{ text: `📎 Вложения (${t._count.attachments})`, payload: cb.ticketPhotos(t.number) }]);
  if (t.status === TicketStatus.WAITING_USER) rows.push([{ text: '✍️ Ответить', payload: cb.ticketReply(t.number) }]);
  rows.push([HOME]);
  return rows;
}

/** Кнопки формируются из роли и статуса; при нажатии всё проверяется на сервере повторно. */
export function adminTicketKeyboardFor(t: TicketWithRelations, admin: User): KeyboardDef {
  const rows: KeyboardDef = [];
  const isOwner = t.assignedExecutorId === admin.id || t.assignedManagerId === admin.id;
  const canManage = isOwner || admin.role === Role.SUPERADMIN;
  if (t._count.attachments > 0) rows.push([{ text: `📎 Вложения (${t._count.attachments})`, payload: cb.ticketPhotos(t.number) }]);

  if ((admin.role === Role.ADMIN || admin.role === Role.SUPERADMIN || admin.role === Role.MANAGER) && t.status !== TicketStatus.CLOSED && t.status !== TicketStatus.REJECTED) {
    rows.push([{ text: '🔁 Подключить / передать другому отделу', payload: cb.adminRouteMenu(t.number) }]);
  }

  if (t.status === TicketStatus.DISTRIBUTION && admin.role === Role.MANAGER) {
    rows.push([{ text: '👷 Назначить исполнителя и срок', payload: cb.adminAssignMenu(t.number) }]);
    rows.push([{ text: '⛔ Отклонить заявку', payload: cb.adminStatusSet(t.number, TicketStatus.REJECTED) }]);
  } else if (t.status === TicketStatus.ASSIGNED && t.assignedExecutorId === admin.id) {
    rows.push([{ text: '✅ Взять в работу', payload: cb.adminAccept(t.number) }]);
  } else if (t.assignedExecutorId === admin.id && ([TicketStatus.IN_PROGRESS, TicketStatus.WAITING_USER, TicketStatus.POSTPONED, TicketStatus.REVISION] as TicketStatus[]).includes(t.status)) {
    if (t.status !== TicketStatus.IN_PROGRESS && t.status !== TicketStatus.REVISION) rows.push([{ text: '▶️ Продолжить работу', payload: cb.adminStatusSet(t.number, TicketStatus.IN_PROGRESS) }]);
    rows.push([
      { text: '❓ Нужна информация', payload: cb.adminStatusSet(t.number, TicketStatus.WAITING_USER) },
      { text: '📦 Жду материалы', payload: cb.adminStatusSet(t.number, TicketStatus.POSTPONED) },
    ]);
    rows.push([{ text: '✅ Работа выполнена — на проверку', payload: cb.adminStatusSet(t.number, TicketStatus.QUALITY_CHECK) }]);
  } else if (t.status === TicketStatus.QUALITY_CHECK && t.assignedManagerId === admin.id) {
    rows.push([1, 2, 3, 4, 5].map((rating) => ({ text: `✅ Закрыть ${rating}⭐`, payload: cb.adminReviewRate(t.number, rating) })));
    rows.push([{ text: '🛠 Вернуть на доработку', payload: cb.adminStatusSet(t.number, TicketStatus.REVISION) }]);
  }
  rows.push([{ text: '💬 Добавить комментарий', payload: cb.adminCommentMenu(t.number) }]);
  rows.push([{ text: '📜 История', payload: cb.adminHistory(t.number) }]);
  rows.push([HOME]);
  return rows;
}

export function statusMenuKeyboard(t: TicketWithRelations): KeyboardDef {
  const transitions = allowedTransitions(t.status).filter((s) => !(t.status === TicketStatus.QUALITY_CHECK && s === TicketStatus.RESOLVED));
  const rows: KeyboardDef = transitions.map((s) => [
    { text: STATUS_LABEL[s], payload: cb.adminStatusSet(t.number, s) },
  ]);
  if (t.status === TicketStatus.QUALITY_CHECK) {
    rows.unshift([1, 2, 3, 4, 5].map((rating) => ({ text: `✅ ${rating}⭐`, payload: cb.adminReviewRate(t.number, rating) })));
  }
  rows.push([{ text: '⬅️ К заявке', payload: cb.ticket(t.number) }]);
  return rows;
}

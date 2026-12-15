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
  if (t.status === TicketStatus.CLOSED && t.qualityRating === null) {
    rows.push([1, 2, 3, 4, 5].map((rating) => ({ text: `${rating} ⭐`, payload: cb.ticketRate(t.number, rating) })));
  }
  rows.push([HOME]);
  return rows;
}

/** Кнопки формируются из роли и статуса; при нажатии всё проверяется на сервере повторно. */
export function adminTicketKeyboardFor(t: TicketWithRelations, admin: User): KeyboardDef {
  const rows: KeyboardDef = [];
  const isOwner = t.assignedExecutorId === admin.id || t.assignedManagerId === admin.id;
  const canManage = isOwner || admin.role === Role.SUPERADMIN;
  if (t._count.attachments > 0) rows.push([{ text: `📎 Вложения (${t._count.attachments})`, payload: cb.ticketPhotos(t.number) }]);

  if (t.status === TicketStatus.NEW) {
    if (admin.role === Role.ADMIN || admin.role === Role.SUPERADMIN) {
      rows.push([{ text: '🧭 Направить в подразделение', payload: cb.adminRouteMenu(t.number) }]);
      rows.push([{ text: '⛔ Отклонить', payload: cb.adminStatusSet(t.number, TicketStatus.REJECTED) }]);
    }
  } else if (t.status === TicketStatus.DISTRIBUTION && (t.assignedManagerId === admin.id || admin.role === Role.SUPERADMIN)) {
    rows.push([{ text: '👷 Назначить исполнителя', payload: cb.adminAssignMenu(t.number) }]);
    rows.push([{ text: '⛔ Отклонить', payload: cb.adminStatusSet(t.number, TicketStatus.REJECTED) }]);
  } else if (t.status === TicketStatus.ASSIGNED && t.assignedExecutorId === admin.id) {
    rows.push([{ text: '✅ Взять в работу', payload: cb.adminAccept(t.number) }]);
  } else if (canManage && allowedTransitions(t.status).length > 0) {
    const label = t.status === TicketStatus.WAITING_USER || t.status === TicketStatus.POSTPONED || t.status === TicketStatus.RESOLVED
      ? '🔄 Изменить статус / вернуть в работу'
      : '🔄 Изменить статус';
    rows.push([{ text: label, payload: cb.adminStatusMenu(t.number) }]);
  }
  rows.push([{ text: '💬 Добавить комментарий', payload: cb.adminCommentMenu(t.number) }]);
  if (canManage && t.status !== TicketStatus.NEW && t.status !== TicketStatus.CLOSED) {
    rows.push([{ text: '🔁 Передать', payload: cb.adminTransferMenu(t.number) }]);
  }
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

import { CommentVisibility, TicketStatus } from '@prisma/client';
import { formatDate, truncate } from '../utils/text';
import type { TicketWithRelations } from '../repositories/ticket.repository';

export const STATUS_LABEL: Readonly<Record<TicketStatus, string>> = {
  NEW: '🆕 Новая',
  DISTRIBUTION: '🧭 На распределении',
  ASSIGNED: '👤 Назначена',
  IN_PROGRESS: '🔧 В работе',
  WAITING_USER: '⏳ Ждём ответа',
  POSTPONED: '📦 Ожидает материалы',
  QUALITY_CHECK: '🔎 На проверке',
  REVISION: '🛠 На доработке',
  RESOLVED: '✅ Решена',
  CLOSED: '🔒 Закрыта',
  REJECTED: '⛔ Отклонена',
};

export const VISIBILITY_LABEL: Readonly<Record<CommentVisibility, string>> = {
  INTERNAL: 'внутренний',
  USER: 'для пользователя',
};

export const ticketLine = (t: TicketWithRelations): string =>
  truncate(`#${t.number} · ${STATUS_LABEL[t.status]} · ${t.branch.name}, ${t.room}`, 60);

const photoLine = (t: TicketWithRelations): string[] => (t._count.attachments > 0 ? [`Вложений: ${t._count.attachments}`] : []);
const departmentLine = (t: TicketWithRelations): string => {
  const names = t.participatingDepartments.map((item) => `${item.isPrimary ? '★ ' : ''}${item.department.name}`);
  return names.length ? `Подразделения: ${names.join(', ')}` : t.department ? `Подразделение: ${t.department.name}` : 'Подразделение: ещё не определено';
};

export function userTicketCard(t: TicketWithRelations): string {
  return [
    `Заявка #${t.number}`,
    `Статус: ${STATUS_LABEL[t.status]}`,
    `Категория: ${t.category.name}`,
    `Филиал: ${t.branch.name}`,
    `Кабинет: ${t.room}`,
    `Проблема: ${t.description}`,
    `Создана: ${formatDate(t.createdAt)}`,
    ...photoLine(t),
    departmentLine(t),
    t.assignedExecutor ? `Исполнитель: ${t.assignedExecutor.displayName}` : 'Исполнитель: ещё не назначен',
    ...(t.dueAt ? [`Срок: ${formatDate(t.dueAt)}`] : []),
    ...(t.managerRating ? [`Оценка руководителя: ${t.managerRating}/5`] : []),
  ].join('\n');
}

export function adminTicketCard(t: TicketWithRelations): string {
  return [
    `Заявка #${t.number}`,
    `Статус: ${STATUS_LABEL[t.status]}`,
    `Категория: ${t.category.name}`,
    `Филиал: ${t.branch.name}`,
    `Кабинет: ${t.room}`,
    `Автор: ${t.user.displayName}`,
    `Проблема: ${t.description}`,
    `Создана: ${formatDate(t.createdAt)}`,
    ...photoLine(t),
    departmentLine(t),
    t.assignedManager ? `Руководитель: ${t.assignedManager.displayName}` : 'Руководитель: не назначен',
    t.assignedExecutor ? `Исполнитель: ${t.assignedExecutor.displayName}` : 'Исполнитель: не назначен',
    ...(t.dueAt ? [`Срок: ${formatDate(t.dueAt)}`] : []),
    ...(t.managerRating ? [`Оценка руководителя: ${t.managerRating}/5`] : []),
  ].join('\n');
}

export const draftCard = (categoryName: string, branchName: string, room: string, description: string, photos = 0, files = 0, departments: string[] = []): string =>
  ['Проверьте заявку:', `Категория: ${categoryName}`, `Филиал: ${branchName}`, ...(departments.length ? [`Подразделения: ${departments.join(', ')}`] : []), `Кабинет: ${room}`, `Проблема: ${description}`, ...(photos > 0 ? [`Фото: ${photos}`] : []), ...(files > 0 ? [`Файлы: ${files}`] : [])].join('\n');

export const statusChangedText = (number: number, status: TicketStatus): string => {
  switch (status) {
    case TicketStatus.IN_PROGRESS:
      return `Заявка #${number} принята в работу`;
    case TicketStatus.DISTRIBUTION:
      return `Заявка #${number} направлена в подразделение`;
    case TicketStatus.ASSIGNED:
      return `Заявка #${number}: назначен исполнитель`;
    case TicketStatus.QUALITY_CHECK:
      return `Заявка #${number} передана руководителю на проверку`;
    case TicketStatus.REVISION:
      return `Заявка #${number} возвращена на доработку`;
    case TicketStatus.RESOLVED:
      return `Заявка #${number} принята руководителем`;
    case TicketStatus.CLOSED:
      return `Заявка #${number} выполнена`;
    default:
      return `Заявка #${number}: статус изменён — ${STATUS_LABEL[status]}`;
  }
};

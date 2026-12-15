import { TicketStatus } from '@prisma/client';

/** Единственный источник правды о допустимых сменах статуса (кнопки и проверки сервиса). */
const TRANSITIONS: Readonly<Record<TicketStatus, readonly TicketStatus[]>> = {
  NEW: [TicketStatus.DISTRIBUTION, TicketStatus.REJECTED],
  DISTRIBUTION: [TicketStatus.ASSIGNED, TicketStatus.REJECTED],
  ASSIGNED: [TicketStatus.IN_PROGRESS],
  IN_PROGRESS: [TicketStatus.WAITING_USER, TicketStatus.POSTPONED, TicketStatus.QUALITY_CHECK],
  WAITING_USER: [TicketStatus.IN_PROGRESS, TicketStatus.POSTPONED],
  POSTPONED: [TicketStatus.IN_PROGRESS],
  QUALITY_CHECK: [TicketStatus.RESOLVED, TicketStatus.REVISION],
  REVISION: [TicketStatus.IN_PROGRESS],
  RESOLVED: [TicketStatus.CLOSED, TicketStatus.REVISION],
  CLOSED: [],
  REJECTED: [],
};

export function allowedTransitions(from: TicketStatus): readonly TicketStatus[] {
  return TRANSITIONS[from];
}

export function canTransition(from: TicketStatus, to: TicketStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export const ACTIVE_STATUSES: readonly TicketStatus[] = [
  TicketStatus.NEW,
  TicketStatus.DISTRIBUTION,
  TicketStatus.ASSIGNED,
  TicketStatus.IN_PROGRESS,
  TicketStatus.WAITING_USER,
  TicketStatus.POSTPONED,
  TicketStatus.RESOLVED,
  TicketStatus.QUALITY_CHECK,
  TicketStatus.REVISION,
];

export const CLOSED_STATUSES: readonly TicketStatus[] = [TicketStatus.CLOSED, TicketStatus.REJECTED];

/** Статусы «в работе» для очереди администратора. */
export const IN_WORK_STATUSES: readonly TicketStatus[] = [
  TicketStatus.IN_PROGRESS,
  TicketStatus.WAITING_USER,
  TicketStatus.POSTPONED,
  TicketStatus.ASSIGNED,
  TicketStatus.QUALITY_CHECK,
  TicketStatus.REVISION,
];

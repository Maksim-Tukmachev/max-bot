import { REPORT_TZ } from '../config/timezone';
import { AuditAction } from '../domain/enums';
import type { AuditEntryView, AuditPage } from '../services/audit-view.service';
import { formatShortDateTime } from '../utils/dates';
import { STATUS_LABEL } from './ticket.messages';
import type { TicketStatus } from '@prisma/client';

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export function describeAudit(e: AuditEntryView): string {
  const t = e.ticketNumber !== null ? `#${e.ticketNumber}` : '';
  const m = e.metadata;
  switch (e.action) {
    case AuditAction.TicketCreated:
      return `создал заявку ${t}`;
    case AuditAction.TicketAccepted:
      return `принял заявку ${t}`;
    case AuditAction.TicketStatusChanged: {
      const from = str(m.from) as TicketStatus | null;
      const to = str(m.to) as TicketStatus | null;
      return `статус заявки ${t}: ${from ? STATUS_LABEL[from] : '?'} → ${to ? STATUS_LABEL[to] : '?'}`;
    }
    case AuditAction.TicketTransferred:
      return `передал заявку ${t} → ${str(m.toName) ?? '?'}`;
    case AuditAction.TicketCommentCreated:
      return `комментарий к заявке ${t} (${m.visibility === 'INTERNAL' ? 'внутренний' : 'для пользователя'})`;
    case AuditAction.TicketClosed:
      return `закрыл заявку ${t}`;
    case AuditAction.AdminActivated:
      return 'активировал доступ администратора';
    case AuditAction.AdminCreated:
      return 'назначен администратором';
    case AuditAction.AdminDisabled:
      return 'снял права администратора';
    case AuditAction.ActivationCodeCreated:
      return 'создал код активации';
    case AuditAction.AccessDenied: {
      const what = str(m.permission) ?? str(m.reason) ?? '';
      return `отказ в доступе${what ? ` (${what})` : ''}${t ? ` к заявке ${t}` : ''}`;
    }
    default:
      return e.action;
  }
}

const CATEGORY_TITLE = { all: 'все события', denied: 'отказы в доступе', admins: 'администраторы', tickets: 'заявки' } as const;

export function auditPageText(category: keyof typeof CATEGORY_TITLE, page: AuditPage): string {
  const head = `📜 Журнал действий: ${CATEGORY_TITLE[category]} (всего ${page.total}, стр. ${page.page + 1}/${page.pages})`;
  if (page.items.length === 0) return `${head}\n\nЗаписей нет.`;
  return [head, '', ...page.items.map((e) => `${formatShortDateTime(e.at, REPORT_TZ)} · ${e.actorName ?? 'система'} — ${describeAudit(e)}`)].join('\n');
}

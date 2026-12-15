import type { PrismaClient, User } from '@prisma/client';
import { LIMITS } from '../config/constants';
import { AuditAction } from '../domain/enums';
import { Permission } from '../domain/permissions';
import { AuditRepository } from '../repositories/audit.repository';
import type { PermissionService } from './permission.service';

export type AuditCategory = 'all' | 'denied' | 'admins' | 'tickets';

const ACTIONS: Readonly<Record<AuditCategory, readonly AuditAction[] | null>> = {
  all: null,
  denied: [AuditAction.AccessDenied],
  admins: [AuditAction.AdminActivated, AuditAction.AdminCreated, AuditAction.AdminDisabled, AuditAction.ActivationCodeCreated],
  tickets: [
    AuditAction.TicketCreated,
    AuditAction.TicketAccepted,
    AuditAction.TicketStatusChanged,
    AuditAction.TicketTransferred,
    AuditAction.TicketCommentCreated,
    AuditAction.TicketClosed,
  ],
};

export interface AuditEntryView {
  id: number;
  at: Date;
  actorName: string | null;
  action: string;
  ticketNumber: number | null;
  metadata: Record<string, unknown>;
}

export interface AuditPage {
  items: AuditEntryView[];
  total: number;
  page: number;
  pages: number;
}

/** Просмотр журнала аудита — только для superadmin. */
export class AuditViewService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly repo: AuditRepository,
    private readonly permissions: PermissionService,
  ) {}

  async page(actor: User, category: AuditCategory, page: number): Promise<AuditPage> {
    await this.permissions.require(actor, Permission.ViewAudit);
    const { rows, total, numberById } = await this.repo.listPage(this.prisma, ACTIONS[category], page * LIMITS.AUDIT_PAGE_SIZE, LIMITS.AUDIT_PAGE_SIZE);
    return {
      items: rows.map((r) => ({
        id: r.id,
        at: r.createdAt,
        actorName: r.actor?.displayName ?? null,
        action: r.action,
        ticketNumber: r.entityType === 'Ticket' && r.entityId ? (numberById.get(Number(r.entityId)) ?? null) : null,
        metadata: r.metadata && typeof r.metadata === 'object' && !Array.isArray(r.metadata) ? (r.metadata as Record<string, unknown>) : {},
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / LIMITS.AUDIT_PAGE_SIZE)),
    };
  }
}

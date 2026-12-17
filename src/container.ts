import type { Bot } from '@maxhub/max-bot-api';
import type { PrismaClient } from '@prisma/client';
import { LIMITS } from './config/constants';
import { registerBot } from './bot/bot';
import { UpdateRouter } from './bot/update-router';
import { AdminHandler } from './handlers/admin.handler';
import { ArchiveHandler } from './handlers/archive.handler';
import { StatsHandler } from './handlers/stats.handler';
import { SuperHandler } from './handlers/super.handler';
import { StatsRepository } from './repositories/stats.repository';
import { StatsService } from './services/stats.service';
import { AuditViewService } from './services/audit-view.service';
import { UserHandler } from './handlers/user.handler';
import { UserRateLimiter } from './middleware/user-rate-limit';
import { ActivationCodeRepository } from './repositories/activation-code.repository';
import { AuditRepository } from './repositories/audit.repository';
import { BranchRepository } from './repositories/branch.repository';
import { CommentRepository } from './repositories/comment.repository';
import { SessionRepository } from './repositories/session.repository';
import { TicketHistoryRepository } from './repositories/ticket-history.repository';
import { TicketRepository } from './repositories/ticket.repository';
import { UserRepository } from './repositories/user.repository';
import { DepartmentRepository } from './repositories/department.repository';
import { CategoryRepository } from './repositories/category.repository';
import { WebhookRepository } from './repositories/webhook.repository';
import { ActivationService } from './services/activation.service';
import { AdminTicketService } from './services/admin-ticket.service';
import { AuditService } from './services/audit.service';
import { NotificationService } from './services/notification.service';
import { PermissionService } from './services/permission.service';
import { SessionService } from './services/session.service';
import { TicketService } from './services/ticket.service';
import { UserService } from './services/user.service';
import { WebhookDedupeService } from './services/webhook-dedupe.service';
import type { Messenger } from './types/messenger';
import type { Logger } from './utils/logger';

export interface Container {
  users: UserService;
  tickets: TicketService;
  adminTickets: AdminTicketService;
  activation: ActivationService;
  sessions: SessionService;
  dedupe: WebhookDedupeService;
  audit: AuditService;
  permissions: PermissionService;
  notifications: NotificationService;
  limiter: UserRateLimiter;
  stats: StatsService;
  router: UpdateRouter;
}

/** Корень композиции: единственное место, где собираются зависимости. Messenger подменяется в тестах. */
export function buildContainer(prisma: PrismaClient, messenger: Messenger, log: Logger): Container {
  const userRepo = new UserRepository();
  const branchRepo = new BranchRepository();
  const categoryRepo = new CategoryRepository();
  const departmentRepo = new DepartmentRepository();
  const ticketRepo = new TicketRepository();
  const historyRepo = new TicketHistoryRepository();
  const commentRepo = new CommentRepository();
  const auditRepo = new AuditRepository();
  const sessionRepo = new SessionRepository();

  const audit = new AuditService(prisma, auditRepo, log);
  const permissions = new PermissionService(audit, log);
  const users = new UserService(prisma, userRepo, audit, permissions, log);
  const notifications = new NotificationService(messenger, users, log);
  const tickets = new TicketService(prisma, ticketRepo, branchRepo, categoryRepo, historyRepo, commentRepo, audit, permissions, notifications, log);
  const adminTickets = new AdminTicketService(prisma, ticketRepo, userRepo, departmentRepo, historyRepo, commentRepo, audit, permissions, notifications, log);
  const activation = new ActivationService(prisma, new ActivationCodeRepository(), audit, permissions, log);
  const sessions = new SessionService(prisma, sessionRepo);
  const dedupe = new WebhookDedupeService(prisma, new WebhookRepository());
  const limiter = new UserRateLimiter(LIMITS.USER_ACTIONS_PER_MINUTE);

  const stats = new StatsService(prisma, new StatsRepository(), permissions);

  const router = new UpdateRouter(
    new UserHandler(prisma, tickets, sessions, branchRepo, categoryRepo, departmentRepo),
    new AdminHandler(adminTickets, sessions, users),
    new SuperHandler(users, activation, new AuditViewService(prisma, auditRepo, permissions), sessions),
    new StatsHandler(stats),
    new ArchiveHandler(prisma, adminTickets, sessions, branchRepo),
    sessions,
    permissions,
    log,
  );

  return { users, tickets, adminTickets, activation, sessions, dedupe, audit, permissions, notifications, limiter, stats, router };
}

export function wireBot(bot: Bot, c: Container, log: Logger): void {
  registerBot(bot, { router: c.router, users: c.users, dedupe: c.dedupe, audit: c.audit, limiter: c.limiter, log });
}


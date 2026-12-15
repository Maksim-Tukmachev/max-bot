import { Role, type PrismaClient, type User } from '@prisma/client';
import { AuditAction, AuditEntity } from '../domain/enums';
import { Permission } from '../domain/permissions';
import { UserRepository } from '../repositories/user.repository';
import { ForbiddenError, NotFoundError, ValidationError } from '../utils/errors';
import { LIMITS } from '../config/constants';
import { normalizeText, truncate } from '../utils/text';
import type { Logger } from '../utils/logger';
import type { AuditService } from './audit.service';
import type { PermissionService } from './permission.service';

export class UserService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly users: UserRepository,
    private readonly audit: AuditService,
    private readonly permissions: PermissionService,
    private readonly log: Logger,
  ) {}

  /** Роль всегда берётся из БД по MAX user_id — из входящих данных она не читается. */
  touch(maxUserId: bigint, displayName: string): Promise<User> {
    const name = truncate(normalizeText(displayName) || 'Без имени', LIMITS.DISPLAY_NAME_MAX);
    return this.users.upsertSeen(this.prisma, maxUserId, name);
  }

  /** Единственный способ получить роль SUPERADMIN: идентификатор из окружения при старте. */
  async ensureSuperadmin(maxUserId: bigint): Promise<User> {
    const existing = await this.users.findByMaxId(this.prisma, maxUserId);
    const user = existing
      ? existing.role === Role.SUPERADMIN && existing.isActive
        ? existing
        : await this.prisma.user.update({ where: { id: existing.id }, data: { role: Role.SUPERADMIN, isActive: true } })
      : await this.prisma.user.create({ data: { maxUserId, displayName: 'Superadmin', role: Role.SUPERADMIN } });
    if (!existing || existing.role !== Role.SUPERADMIN) {
      this.log.info({ event: 'superadmin.ensured', userId: user.id }, 'superadmin ensured');
      await this.audit.recordStandalone({
        actorId: null,
        action: AuditAction.AdminCreated,
        entityType: AuditEntity.User,
        entityId: user.id,
        metadata: { role: Role.SUPERADMIN, source: 'env' },
      });
    }
    return user;
  }

  listActiveAdmins(): Promise<User[]> {
    return this.users.listActiveAdmins(this.prisma);
  }

  listDepartmentManagers(departmentId: number): Promise<User[]> {
    return this.prisma.user.findMany({
      where: { departmentId, role: Role.MANAGER, isActive: true },
      orderBy: { displayName: 'asc' },
    });
  }

  async assignStaff(actor: User, maxUserId: bigint, role: 'MANAGER' | 'EXECUTOR', departmentId: number): Promise<User> {
    await this.permissions.require(actor, Permission.ManageStaff);
    const department = await this.prisma.department.findFirst({ where: { id: departmentId, isActive: true } });
    if (!department) throw new ValidationError('Подразделение не найдено.');
    if (actor.role === Role.MANAGER && (role !== Role.EXECUTOR || actor.departmentId !== departmentId)) {
      throw new ForbiddenError('Руководитель может добавлять только исполнителей своего подразделения.');
    }
    const target = await this.users.findByMaxId(this.prisma, maxUserId);
    if (!target) throw new ValidationError('Пользователь сначала должен открыть бота и нажать /start.');
    if (target.role === Role.SUPERADMIN) throw new ForbiddenError('Нельзя изменить роль главного администратора.');
    const updated = await this.prisma.user.update({
      where: { id: target.id },
      data: { role, departmentId, isActive: true },
    });
    await this.audit.recordStandalone({
      actorId: actor.id,
      action: AuditAction.AdminCreated,
      entityType: AuditEntity.User,
      entityId: updated.id,
      metadata: { role, departmentId, source: 'staff_command' },
    });
    return updated;
  }

  async listDepartmentsForStaff(actor: User) {
    await this.permissions.require(actor, Permission.ManageStaff);
    return this.prisma.department.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  }

  async listStaff(actor: User): Promise<(User & { department: { name: string } | null })[]> {
    await this.permissions.require(actor, Permission.ManageStaff);
    return this.prisma.user.findMany({
      where: { role: { in: [Role.MANAGER, Role.EXECUTOR] } },
      include: { department: { select: { name: true } } },
      orderBy: [{ departmentId: 'asc' }, { role: 'asc' }, { displayName: 'asc' }],
    });
  }

  async disableStaff(actor: User, userId: number): Promise<User> {
    await this.permissions.require(actor, Permission.ManageStaff);
    const target = await this.users.findById(this.prisma, userId);
    if (!target || (target.role !== Role.MANAGER && target.role !== Role.EXECUTOR)) throw new NotFoundError(`staff ${userId}`);
    const updated = await this.prisma.user.update({ where: { id: userId }, data: { role: Role.USER, departmentId: null } });
    await this.audit.recordStandalone({ actorId: actor.id, action: AuditAction.AdminDisabled, entityType: AuditEntity.User, entityId: userId, metadata: { previousRole: target.role } });
    return updated;
  }

  async listAdmins(actor: User): Promise<User[]> {
    await this.permissions.require(actor, Permission.ManageAdmins);
    return this.users.listAdmins(this.prisma);
  }

  async disableAdmin(actor: User, adminId: number): Promise<User> {
    await this.permissions.require(actor, Permission.ManageAdmins);
    const target = await this.users.findById(this.prisma, adminId);
    if (!target || target.role === Role.USER) throw new NotFoundError(`admin ${adminId}`);
    if (target.role === Role.SUPERADMIN) throw new ForbiddenError('cannot disable superadmin');
    // Снимаем только админскую роль: как обычный сотрудник человек продолжает пользоваться ботом.
    const updated = await this.prisma.user.update({ where: { id: target.id }, data: { role: Role.USER } });
    this.log.info({ event: 'admin.disabled', actorId: actor.id, targetId: target.id }, 'admin role removed');
    await this.audit.recordStandalone({
      actorId: actor.id,
      action: AuditAction.AdminDisabled,
      entityType: AuditEntity.User,
      entityId: target.id,
    });
    return updated;
  }
}

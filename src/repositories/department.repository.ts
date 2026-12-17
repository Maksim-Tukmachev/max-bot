import { Role, type Department, type User } from '@prisma/client';
import type { Db } from '../utils/prisma';

export class DepartmentRepository {
  listActive(db: Db): Promise<Department[]> {
    return db.department.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  }

  findActiveById(db: Db, id: number): Promise<Department | null> {
    return db.department.findFirst({ where: { id, isActive: true } });
  }

  listActiveForBranch(db: Db, branchId: number): Promise<Department[]> {
    return db.department.findMany({
      where: { isActive: true, branches: { some: { branchId, isActive: true } } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  isAvailableAtBranch(db: Db, departmentId: number, branchId: number): Promise<boolean> {
    return db.departmentBranch.count({ where: { departmentId, branchId, isActive: true } }).then((count) => count > 0);
  }

  listManagers(db: Db, departmentId: number, branchId?: number): Promise<User[]> {
    return db.user.findMany({
      where: {
        role: Role.MANAGER,
        isActive: true,
        OR: [
          { staffAssignments: { some: { departmentId, ...(branchId ? { branchId } : {}) } } },
          { departmentId, staffAssignments: { none: {} } },
        ],
      },
      orderBy: { displayName: 'asc' },
    });
  }

  listExecutors(db: Db, departmentId: number, branchId?: number): Promise<User[]> {
    return db.user.findMany({
      where: {
        role: Role.EXECUTOR,
        isActive: true,
        OR: [
          { staffAssignments: { some: { departmentId, ...(branchId ? { branchId } : {}) } } },
          { departmentId, staffAssignments: { none: {} } },
        ],
      },
      orderBy: { displayName: 'asc' },
    });
  }

  async staffDepartmentIds(db: Db, userId: number, branchId?: number): Promise<number[]> {
    const rows = await db.staffAssignment.findMany({ where: { userId, ...(branchId ? { branchId } : {}) }, select: { departmentId: true }, distinct: ['departmentId'] });
    return rows.map((row) => row.departmentId);
  }

  async staffScopes(db: Db, user: User): Promise<{ departmentId: number; branchId: number }[]> {
    const rows = await db.staffAssignment.findMany({ where: { userId: user.id }, select: { departmentId: true, branchId: true } });
    if (rows.length > 0) return rows;
    if (!user.departmentId) return [];
    const branches = await db.departmentBranch.findMany({ where: { departmentId: user.departmentId, isActive: true }, select: { branchId: true } });
    return branches.map((branch) => ({ departmentId: user.departmentId!, branchId: branch.branchId }));
  }

  async isStaffMember(db: Db, user: User, departmentId: number, branchId: number): Promise<boolean> {
    if (await db.staffAssignment.count({ where: { userId: user.id, departmentId, branchId } })) return true;
    return user.departmentId === departmentId && (await db.staffAssignment.count({ where: { userId: user.id } })) === 0;
  }
}

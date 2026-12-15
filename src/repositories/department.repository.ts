import { Role, type Department, type User } from '@prisma/client';
import type { Db } from '../utils/prisma';

export class DepartmentRepository {
  listActive(db: Db): Promise<Department[]> {
    return db.department.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  }

  findActiveById(db: Db, id: number): Promise<Department | null> {
    return db.department.findFirst({ where: { id, isActive: true } });
  }

  listManagers(db: Db, departmentId: number): Promise<User[]> {
    return db.user.findMany({
      where: { departmentId, role: Role.MANAGER, isActive: true },
      orderBy: { displayName: 'asc' },
    });
  }

  listExecutors(db: Db, departmentId: number): Promise<User[]> {
    return db.user.findMany({
      where: { departmentId, role: Role.EXECUTOR, isActive: true },
      orderBy: { displayName: 'asc' },
    });
  }
}

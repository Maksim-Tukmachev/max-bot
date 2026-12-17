import { Role } from '@prisma/client';

export enum Permission {
  CreateTicket = 'CREATE_TICKET',
  ViewQueue = 'VIEW_QUEUE',
  AcceptTicket = 'ACCEPT_TICKET',
  ChangeStatus = 'CHANGE_STATUS',
  CommentTicket = 'COMMENT_TICKET',
  TransferTicket = 'TRANSFER_TICKET',
  ViewAnyTicket = 'VIEW_ANY_TICKET',
  ViewStats = 'VIEW_STATS',
  ViewAllStats = 'VIEW_ALL_STATS',
  ViewArchive = 'VIEW_ARCHIVE',
  ViewAudit = 'VIEW_AUDIT',
  ManageAdmins = 'MANAGE_ADMINS',
  RouteTicket = 'ROUTE_TICKET',
  AssignExecutor = 'ASSIGN_EXECUTOR',
  ExecuteTicket = 'EXECUTE_TICKET',
  ReviewTicket = 'REVIEW_TICKET',
  ManageStaff = 'MANAGE_STAFF',
}

const USER_PERMISSIONS: readonly Permission[] = [Permission.CreateTicket];
const ADMIN_PERMISSIONS: readonly Permission[] = [
  ...USER_PERMISSIONS,
  Permission.ViewQueue,
  Permission.AcceptTicket,
  Permission.ChangeStatus,
  Permission.CommentTicket,
  Permission.TransferTicket,
  Permission.ViewAnyTicket,
  Permission.ViewStats,
  Permission.ViewArchive,
  Permission.RouteTicket,
  Permission.ManageStaff,
];

const MANAGER_PERMISSIONS: readonly Permission[] = [
  ...USER_PERMISSIONS,
  Permission.ViewQueue,
  Permission.ChangeStatus,
  Permission.CommentTicket,
  Permission.ViewAnyTicket,
  Permission.ViewStats,
  Permission.ViewArchive,
  Permission.AssignExecutor,
  Permission.ReviewTicket,
  Permission.ManageStaff,
  Permission.RouteTicket,
];

const EXECUTOR_PERMISSIONS: readonly Permission[] = [
  ...USER_PERMISSIONS,
  Permission.ViewQueue,
  Permission.AcceptTicket,
  Permission.ChangeStatus,
  Permission.CommentTicket,
  Permission.ViewAnyTicket,
  Permission.ViewArchive,
  Permission.ExecuteTicket,
];

const BY_ROLE: Readonly<Record<Role, readonly Permission[]>> = {
  USER: USER_PERMISSIONS,
  ADMIN: ADMIN_PERMISSIONS,
  MANAGER: MANAGER_PERMISSIONS,
  EXECUTOR: EXECUTOR_PERMISSIONS,
  SUPERADMIN: [...new Set([...ADMIN_PERMISSIONS, ...MANAGER_PERMISSIONS, ...EXECUTOR_PERMISSIONS, Permission.ViewAllStats, Permission.ViewAudit, Permission.ManageAdmins, Permission.ManageStaff])],
};

export function roleHasPermission(role: Role, permission: Permission): boolean {
  return BY_ROLE[role].includes(permission);
}

export const isAdminRole = (role: Role): boolean => role !== Role.USER;

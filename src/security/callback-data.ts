import { TicketStatus } from '@prisma/client';
import { z } from 'zod';
import { LIMITS } from '../config/constants';

export type QueueKind = 'new' | 'prog' | 'mine' | 'all';
export type UserListKind = 'active' | 'closed';
export type CommentKind = 'internal' | 'user';
export type StatsView = 'overview' | 'days' | 'weeks' | 'staff' | 'users';
export type StatsIndex = 1 | 2 | 3;
export type ArchivePeriod = 't' | 'w' | 'm' | 'a';
export type AuditCategoryCode = 'a' | 'd' | 'm' | 't';

/** Типизированный результат разбора payload кнопки. Всё, что не распознано, — `null`. */
export type CallbackAction =
  | { type: 'menu' }
  | { type: 'user_new' }
  | { type: 'user_category'; categoryId: number }
  | { type: 'user_branch'; branchId: number }
  | { type: 'user_department'; departmentId: number }
  | { type: 'user_departments_done' }
  | { type: 'user_send' }
  | { type: 'user_edit' }
  | { type: 'user_cancel' }
  | { type: 'user_list'; kind: UserListKind; page: number }
  | { type: 'ticket_open'; number: number }
  | { type: 'ticket_reply'; number: number }
  | { type: 'ticket_photos'; number: number }
  | { type: 'ticket_rate'; number: number; rating: number }
  | { type: 'admin_queue'; kind: QueueKind; page: number }
  | { type: 'admin_find' }
  | { type: 'admin_accept'; number: number }
  | { type: 'admin_route_menu'; number: number }
  | { type: 'admin_route_department'; number: number; departmentId: number }
  | { type: 'admin_route_manager'; number: number; departmentId: number; managerId: number }
  | { type: 'admin_assign_menu'; number: number }
  | { type: 'admin_assign_executor'; number: number; executorId: number }
  | { type: 'admin_assign_deadline'; number: number; executorId: number; hours: number }
  | { type: 'admin_status_menu'; number: number }
  | { type: 'admin_status_set'; number: number; status: TicketStatus }
  | { type: 'admin_review_rate'; number: number; rating: number }
  | { type: 'admin_comment_menu'; number: number }
  | { type: 'admin_comment_start'; number: number; kind: CommentKind }
  | { type: 'admin_transfer_menu'; number: number }
  | { type: 'admin_transfer_to'; number: number; adminId: number }
  | { type: 'admin_history'; number: number }
  | { type: 'admin_stats_menu' }
  | { type: 'admin_stats'; view: StatsView; idx: StatsIndex }
  | { type: 'admin_archive'; period: ArchivePeriod; branchId: number; page: number; useQuery: boolean }
  | { type: 'admin_archive_branches'; period: ArchivePeriod; useQuery: boolean }
  | { type: 'admin_archive_search'; period: ArchivePeriod; branchId: number }
  | { type: 'super_audit'; category: AuditCategoryCode; page: number }
  | { type: 'super_admins' }
  | { type: 'super_code' }
  | { type: 'super_disable'; adminId: number }
  | { type: 'super_manage' }
  | { type: 'super_staff_role'; role: 'MANAGER' | 'EXECUTOR' }
  | { type: 'super_staff_department'; role: 'MANAGER' | 'EXECUTOR'; departmentId: number }
  | { type: 'super_staff_branch'; role: 'MANAGER' | 'EXECUTOR'; departmentId: number; branchId: number }
  | { type: 'super_staff_disable'; userId: number };

const int = (max: number) => z.coerce.number().int().min(0).max(max);
const id = int(LIMITS.TICKET_NUMBER_MAX);
const page = int(10_000);

const STATUS_CODES: Readonly<Record<string, TicketStatus>> = {
  ip: TicketStatus.IN_PROGRESS,
  wu: TicketStatus.WAITING_USER,
  pp: TicketStatus.POSTPONED,
  rs: TicketStatus.RESOLVED,
  cl: TicketStatus.CLOSED,
  qc: TicketStatus.QUALITY_CHECK,
  rv: TicketStatus.REVISION,
  rj: TicketStatus.REJECTED,
};
const CODE_BY_STATUS = Object.fromEntries(Object.entries(STATUS_CODES).map(([k, v]) => [v, k])) as Record<string, string>;

export const statusToCode = (s: TicketStatus): string => CODE_BY_STATUS[s] ?? '';

const QUEUES = new Set<string>(['new', 'prog', 'mine', 'all']);
const STATS_VIEW_CODE: Readonly<Record<StatsView, string>> = { overview: 'o', days: 'd', weeks: 'w', staff: 'e', users: 'u' };
const STATS_VIEW_BY_CODE = Object.fromEntries(Object.entries(STATS_VIEW_CODE).map(([k, v]) => [v, k])) as Record<string, StatsView>;
const ARCHIVE_PERIODS = new Set<string>(['t', 'w', 'm', 'a']);

export const cb = {
  menu: 'm',
  userNew: 'u:new',
  userCategory: (categoryId: number) => `u:cat:${categoryId}`,
  userBranch: (branchId: number) => `u:br:${branchId}`,
  userDepartment: (departmentId: number) => `u:dep:${departmentId}`,
  userDepartmentsDone: 'u:depd',
  userSend: 'u:send',
  userEdit: 'u:edit',
  userCancel: 'u:cancel',
  userList: (kind: UserListKind, p = 0) => `u:l:${kind === 'active' ? 'a' : 'c'}:${p}`,
  ticket: (n: number) => `t:${n}`,
  ticketReply: (n: number) => `t:rep:${n}`,
  ticketPhotos: (n: number) => `t:ph:${n}`,
  ticketRate: (n: number, rating: number) => `t:rate:${n}:${rating}`,
  adminQueue: (kind: QueueKind, p = 0) => `a:q:${kind}:${p}`,
  adminFind: 'a:find',
  adminStatsMenu: 'a:s',
  adminStats: (view: StatsView, idx: StatsIndex) => `a:s:${STATS_VIEW_CODE[view]}:${idx}`,
  adminArchive: (period: ArchivePeriod, branchId = 0, page = 0, useQuery = false) => `a:ar:${period}:${branchId}:${page}:${useQuery ? 1 : 0}`,
  adminArchiveBranches: (period: ArchivePeriod, useQuery = false) => `a:arb:${period}:${useQuery ? 1 : 0}`,
  adminArchiveSearch: (period: ArchivePeriod, branchId = 0) => `a:ars:${period}:${branchId}`,
  adminAccept: (n: number) => `a:acc:${n}`,
  adminRouteMenu: (n: number) => `a:rt:${n}`,
  adminRouteDepartment: (n: number, departmentId: number) => `a:rt:${n}:${departmentId}`,
  adminRouteManager: (n: number, departmentId: number, managerId: number) => `a:rt:${n}:${departmentId}:${managerId}`,
  adminAssignMenu: (n: number) => `a:as:${n}`,
  adminAssignExecutor: (n: number, executorId: number) => `a:as:${n}:${executorId}`,
  adminAssignDeadline: (n: number, executorId: number, hours: number) => `a:asd:${n}:${executorId}:${hours}`,
  adminStatusMenu: (n: number) => `a:st:${n}`,
  adminStatusSet: (n: number, s: TicketStatus) => `a:st:${n}:${statusToCode(s)}`,
  adminReviewRate: (n: number, rating: number) => `a:qr:${n}:${rating}`,
  adminCommentMenu: (n: number) => `a:cm:${n}`,
  adminCommentStart: (n: number, k: CommentKind) => `a:cm:${n}:${k === 'internal' ? 'i' : 'u'}`,
  adminTransferMenu: (n: number) => `a:tr:${n}`,
  adminTransferTo: (n: number, adminId: number) => `a:tr:${n}:${adminId}`,
  adminHistory: (n: number) => `a:h:${n}`,
  superAdmins: 's:adm',
  superAudit: (category: AuditCategoryCode = 'a', page = 0) => `s:log:${category}:${page}`,
  superCode: 's:code',
  superDisable: (adminId: number) => `s:off:${adminId}`,
  superManage: 's:manage',
  superStaffRole: (role: 'MANAGER' | 'EXECUTOR') => `s:role:${role === 'MANAGER' ? 'm' : 'e'}`,
  superStaffDepartment: (role: 'MANAGER' | 'EXECUTOR', departmentId: number) => `s:dept:${role === 'MANAGER' ? 'm' : 'e'}:${departmentId}`,
  superStaffBranch: (role: 'MANAGER' | 'EXECUTOR', departmentId: number, branchId: number) => `s:br:${role === 'MANAGER' ? 'm' : 'e'}:${departmentId}:${branchId}`,
  superStaffDisable: (userId: number) => `s:staffoff:${userId}`,
} as const;

export function parseCallback(payload: string | undefined | null): CallbackAction | null {
  if (!payload || payload.length > 64) return null;
  const p = payload.split(':');
  const num = (v: string | undefined, schema: z.ZodType<number>): number | null => {
    const r = schema.safeParse(v);
    return r.success ? r.data : null;
  };
  const [a, b, c, d] = p;

  switch (a) {
    case 'm':
      return p.length === 1 ? { type: 'menu' } : null;
    case 'u': {
      if (b === 'new' && p.length === 2) return { type: 'user_new' };
      if (b === 'cat' && p.length === 3) {
        const categoryId = num(c, id);
        return categoryId === null ? null : { type: 'user_category', categoryId };
      }
      if (b === 'send' && p.length === 2) return { type: 'user_send' };
      if (b === 'edit' && p.length === 2) return { type: 'user_edit' };
      if (b === 'cancel' && p.length === 2) return { type: 'user_cancel' };
      if (b === 'br' && p.length === 3) {
        const branchId = num(c, id);
        return branchId === null ? null : { type: 'user_branch', branchId };
      }
      if (b === 'dep' && p.length === 3) {
        const departmentId = num(c, id);
        return departmentId === null ? null : { type: 'user_department', departmentId };
      }
      if (b === 'depd' && p.length === 2) return { type: 'user_departments_done' };
      if (b === 'l' && p.length === 4 && (c === 'a' || c === 'c')) {
        const pg = num(d, page);
        return pg === null ? null : { type: 'user_list', kind: c === 'a' ? 'active' : 'closed', page: pg };
      }
      return null;
    }
    case 't': {
      if (b === 'ph' && p.length === 3) {
        const n = num(c, id);
        return n === null ? null : { type: 'ticket_photos', number: n };
      }
      if (b === 'rep' && p.length === 3) {
        const n = num(c, id);
        return n === null ? null : { type: 'ticket_reply', number: n };
      }
      if (b === 'rate' && p.length === 4) {
        const n = num(c, id);
        const rating = num(d, int(5));
        return n === null || rating === null || rating < 1 ? null : { type: 'ticket_rate', number: n, rating };
      }
      if (p.length === 2) {
        const n = num(b, id);
        return n === null ? null : { type: 'ticket_open', number: n };
      }
      return null;
    }
    case 'a': {
      if (b === 'find' && p.length === 2) return { type: 'admin_find' };
      if (b === 's' && p.length === 2) return { type: 'admin_stats_menu' };
      if (b === 's' && p.length === 4) {
        const view = c ? STATS_VIEW_BY_CODE[c] : undefined;
        const idx = Number(d);
        return view && (idx === 1 || idx === 2 || idx === 3) ? { type: 'admin_stats', view, idx } : null;
      }
      if (b === 'ar' && p.length === 6 && c && ARCHIVE_PERIODS.has(c) && (p[5] === '0' || p[5] === '1')) {
        const branchId = num(d, id);
        const pg = num(p[4], page);
        return branchId === null || pg === null ? null : { type: 'admin_archive', period: c as ArchivePeriod, branchId, page: pg, useQuery: p[5] === '1' };
      }
      if (b === 'arb' && p.length === 4 && c && ARCHIVE_PERIODS.has(c) && (d === '0' || d === '1')) {
        return { type: 'admin_archive_branches', period: c as ArchivePeriod, useQuery: d === '1' };
      }
      if (b === 'ars' && p.length === 4 && c && ARCHIVE_PERIODS.has(c)) {
        const branchId = num(d, id);
        return branchId === null ? null : { type: 'admin_archive_search', period: c as ArchivePeriod, branchId };
      }
      if (b === 'q' && p.length === 4 && c && QUEUES.has(c)) {
        const pg = num(d, page);
        return pg === null ? null : { type: 'admin_queue', kind: c as QueueKind, page: pg };
      }
      const n = num(c, id);
      if (n === null) return null;
      if (b === 'acc' && p.length === 3) return { type: 'admin_accept', number: n };
      if (b === 'rt') {
        if (p.length === 3) return { type: 'admin_route_menu', number: n };
        const departmentId = num(d, id);
        if (departmentId === null) return null;
        if (p.length === 4) return { type: 'admin_route_department', number: n, departmentId };
        const managerId = num(p[4], id);
        return p.length === 5 && managerId !== null ? { type: 'admin_route_manager', number: n, departmentId, managerId } : null;
      }
      if (b === 'as') {
        if (p.length === 3) return { type: 'admin_assign_menu', number: n };
        const executorId = num(d, id);
        return p.length === 4 && executorId !== null ? { type: 'admin_assign_executor', number: n, executorId } : null;
      }
      if (b === 'asd' && p.length === 5) {
        const executorId = num(d, id);
        const hours = num(p[4], int(24 * 30));
        return executorId === null || hours === null || ![24, 72, 168].includes(hours) ? null : { type: 'admin_assign_deadline', number: n, executorId, hours };
      }
      if (b === 'h' && p.length === 3) return { type: 'admin_history', number: n };
      if (b === 'qr' && p.length === 4) {
        const rating = num(d, int(5));
        return rating === null || rating < 1 ? null : { type: 'admin_review_rate', number: n, rating };
      }
      if (b === 'st') {
        if (p.length === 3) return { type: 'admin_status_menu', number: n };
        const status = d ? STATUS_CODES[d] : undefined;
        return p.length === 4 && status ? { type: 'admin_status_set', number: n, status } : null;
      }
      if (b === 'cm') {
        if (p.length === 3) return { type: 'admin_comment_menu', number: n };
        if (p.length === 4 && (d === 'i' || d === 'u')) {
          return { type: 'admin_comment_start', number: n, kind: d === 'i' ? 'internal' : 'user' };
        }
        return null;
      }
      if (b === 'tr') {
        if (p.length === 3) return { type: 'admin_transfer_menu', number: n };
        const adminId = num(d, id);
        return p.length === 4 && adminId !== null ? { type: 'admin_transfer_to', number: n, adminId } : null;
      }
      return null;
    }
    case 's': {
      if (b === 'adm' && p.length === 2) return { type: 'super_admins' };
      if (b === 'manage' && p.length === 2) return { type: 'super_manage' };
      if (b === 'role' && p.length === 3 && (c === 'm' || c === 'e')) return { type: 'super_staff_role', role: c === 'm' ? 'MANAGER' : 'EXECUTOR' };
      if (b === 'dept' && p.length === 4 && (c === 'm' || c === 'e')) {
        const departmentId = num(d, id);
        return departmentId === null ? null : { type: 'super_staff_department', role: c === 'm' ? 'MANAGER' : 'EXECUTOR', departmentId };
      }
      if (b === 'br' && p.length === 5 && (c === 'm' || c === 'e')) {
        const departmentId = num(d, id);
        const branchId = num(p[4], id);
        return departmentId === null || branchId === null ? null : { type: 'super_staff_branch', role: c === 'm' ? 'MANAGER' : 'EXECUTOR', departmentId, branchId };
      }
      if (b === 'staffoff' && p.length === 3) {
        const userId = num(c, id);
        return userId === null ? null : { type: 'super_staff_disable', userId };
      }
      if (b === 'log' && p.length === 4 && (c === 'a' || c === 'd' || c === 'm' || c === 't')) {
        const pg = num(d, page);
        return pg === null ? null : { type: 'super_audit', category: c, page: pg };
      }
      if (b === 'code' && p.length === 2) return { type: 'super_code' };
      if (b === 'off' && p.length === 3) {
        const adminId = num(c, id);
        return adminId === null ? null : { type: 'super_disable', adminId };
      }
      return null;
    }
    default:
      return null;
  }
}

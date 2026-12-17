import { TicketStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { cb, parseCallback } from '../../src/security/callback-data';

describe('parseCallback', () => {
  it('разбирает все генерируемые payload (round-trip)', () => {
    expect(parseCallback(cb.menu)).toEqual({ type: 'menu' });
    expect(parseCallback(cb.userBranch(3))).toEqual({ type: 'user_branch', branchId: 3 });
    expect(parseCallback(cb.userCategory(4))).toEqual({ type: 'user_category', categoryId: 4 });
    expect(parseCallback(cb.userDepartment(5))).toEqual({ type: 'user_department', departmentId: 5 });
    expect(parseCallback(cb.userDepartmentsDone)).toEqual({ type: 'user_departments_done' });
    expect(parseCallback(cb.userList('closed', 2))).toEqual({ type: 'user_list', kind: 'closed', page: 2 });
    expect(parseCallback(cb.ticketPhotos(15))).toEqual({ type: 'ticket_photos', number: 15 });
    expect(parseCallback(cb.ticketRate(15, 5))).toEqual({ type: 'ticket_rate', number: 15, rating: 5 });
    expect(parseCallback(cb.ticket(15))).toEqual({ type: 'ticket_open', number: 15 });
    expect(parseCallback(cb.adminQueue('mine', 1))).toEqual({ type: 'admin_queue', kind: 'mine', page: 1 });
    expect(parseCallback(cb.adminAccept(9))).toEqual({ type: 'admin_accept', number: 9 });
    expect(parseCallback(cb.adminRouteManager(9, 3, 7))).toEqual({ type: 'admin_route_manager', number: 9, departmentId: 3, managerId: 7 });
    expect(parseCallback(cb.adminAssignExecutor(9, 8))).toEqual({ type: 'admin_assign_executor', number: 9, executorId: 8 });
    expect(parseCallback(cb.adminAssignDeadline(9, 8, 72))).toEqual({ type: 'admin_assign_deadline', number: 9, executorId: 8, hours: 72 });
    expect(parseCallback(cb.adminReviewRate(9, 4))).toEqual({ type: 'admin_review_rate', number: 9, rating: 4 });
    expect(parseCallback(cb.adminStatusSet(9, TicketStatus.RESOLVED))).toEqual({ type: 'admin_status_set', number: 9, status: TicketStatus.RESOLVED });
    expect(parseCallback(cb.adminCommentStart(9, 'user'))).toEqual({ type: 'admin_comment_start', number: 9, kind: 'user' });
    expect(parseCallback(cb.adminTransferTo(9, 4))).toEqual({ type: 'admin_transfer_to', number: 9, adminId: 4 });
    expect(parseCallback(cb.superDisable(2))).toEqual({ type: 'super_disable', adminId: 2 });
    expect(parseCallback(cb.superManage)).toEqual({ type: 'super_manage' });
    expect(parseCallback(cb.superStaffRole('MANAGER'))).toEqual({ type: 'super_staff_role', role: 'MANAGER' });
    expect(parseCallback(cb.superStaffDepartment('EXECUTOR', 3))).toEqual({ type: 'super_staff_department', role: 'EXECUTOR', departmentId: 3 });
    expect(parseCallback(cb.superStaffBranch('MANAGER', 3, 2))).toEqual({ type: 'super_staff_branch', role: 'MANAGER', departmentId: 3, branchId: 2 });
  });

  it('отвергает мусор, лишние сегменты, отрицательные и нечисловые значения', () => {
    for (const bad of [undefined, '', 'x', 'a:acc', 'a:acc:-1', 'a:acc:abc', 'a:acc:1:2', 'a:st:1:zz', 'a:q:evil:0', 'u:br:1.5', 't:rate:1:0', 't:rate:1:6', 't:99999999999', 'm:1', 'x'.repeat(100)]) {
      expect(parseCallback(bad)).toBeNull();
    }
  });
});

describe('parseCallback: статистика и архив', () => {
  it('round-trip', () => {
    expect(parseCallback(cb.adminStatsMenu)).toEqual({ type: 'admin_stats_menu' });
    expect(parseCallback(cb.adminStats('staff', 3))).toEqual({ type: 'admin_stats', view: 'staff', idx: 3 });
    expect(parseCallback(cb.adminArchive('m', 2, 3, true))).toEqual({ type: 'admin_archive', period: 'm', branchId: 2, page: 3, useQuery: true });
    expect(parseCallback(cb.adminArchiveBranches('w', false))).toEqual({ type: 'admin_archive_branches', period: 'w', useQuery: false });
    expect(parseCallback(cb.adminArchiveSearch('a', 4))).toEqual({ type: 'admin_archive_search', period: 'a', branchId: 4 });
  });
  it('отвергает подделки', () => {
    for (const bad of ['a:s:x:1', 'a:s:o:4', 'a:s:o:0', 'a:s:o:1:1', 'a:ar:z:0:0:0', 'a:ar:a:-1:0:0', 'a:ar:a:0:0:2', 'a:ar:a:0:0', 'a:arb:a:2', 'a:ars:q:0']) {
      expect(parseCallback(bad)).toBeNull();
    }
  });
});

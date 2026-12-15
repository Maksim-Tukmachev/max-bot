import { Prisma } from '@prisma/client';
import type { Db } from '../utils/prisma';

export interface DateRange {
  /** Первый день периода, включительно (YYYY-MM-DD в часовом поясе отчётов). */
  fromDay: string;
  /** День после последнего (исключительно). */
  toDay: string;
}

export interface Overview {
  created: number;
  /** Закрыто окончательно; сохранено отдельно от completed для архивных отчётов. */
  closed: number;
  completed: number;
  active: number;
  overdue: number;
  avgAcceptSeconds: number | null;
  avgExecutionSeconds: number | null;
  avgQualityRating: number | null;
  onTimePercent: number | null;
  current: Record<string, number>;
  byBranch: { name: string; count: number }[];
  byDepartment: { name: string; count: number }[];
  byExecutor: { name: string; count: number }[];
  byCategory: { name: string; count: number }[];
}

export interface DayRow {
  day: string;
  created: number;
  closed: number;
}

export interface WeekRow {
  weekStart: string;
  created: number;
  closed: number;
}

export interface EmployeeRow {
  adminId: number;
  name: string;
  accepted: number;
  avgAcceptSeconds: number | null;
  done: number;
  avgDoneSeconds: number | null;
  load: number;
}

export interface RequesterRow {
  name: string;
  count: number;
}

const num = (v: unknown): number => Number(v ?? 0);
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Только параметризованные запросы (Prisma.sql): значения никогда не склеиваются со строкой SQL. */
export class StatsRepository {
  private bounds(range: DateRange, tz: string) {
    return {
      from: Prisma.sql`((${range.fromDay}::date)::timestamp AT TIME ZONE ${tz}::text)`,
      to: Prisma.sql`((${range.toDay}::date)::timestamp AT TIME ZONE ${tz}::text)`,
    };
  }

  async overview(db: Db, range: DateRange, tz: string, departmentId: number | null = null): Promise<Overview> {
    const { from, to } = this.bounds(range, tz);
    const [row] = await db.$queryRaw<
      { created: bigint; closed: bigint; completed: bigint; active: bigint; overdue: bigint; avg_accept: number | null; avg_execution: number | null; avg_rating: number | null; on_time_pct: number | null }[]
    >(Prisma.sql`
      SELECT
        (SELECT count(*) FROM "Ticket" WHERE ("createdAt" AT TIME ZONE 'UTC') >= ${from} AND ("createdAt" AT TIME ZONE 'UTC') < ${to} AND (${departmentId}::int IS NULL OR "departmentId" = ${departmentId}::int)) AS created,
        (SELECT count(*) FROM "Ticket" WHERE ("closedAt" AT TIME ZONE 'UTC') >= ${from} AND ("closedAt" AT TIME ZONE 'UTC') < ${to} AND (${departmentId}::int IS NULL OR "departmentId" = ${departmentId}::int)) AS closed,
        (SELECT count(*) FROM "Ticket" WHERE ("resolvedAt" AT TIME ZONE 'UTC') >= ${from} AND ("resolvedAt" AT TIME ZONE 'UTC') < ${to} AND (${departmentId}::int IS NULL OR "departmentId" = ${departmentId}::int)) AS completed,
        (SELECT count(*) FROM "Ticket" WHERE status NOT IN ('CLOSED', 'REJECTED') AND (${departmentId}::int IS NULL OR "departmentId" = ${departmentId}::int)) AS active,
        (SELECT count(*) FROM "Ticket" WHERE status NOT IN ('CLOSED', 'REJECTED') AND "dueAt" IS NOT NULL AND now() > "dueAt" AND (${departmentId}::int IS NULL OR "departmentId" = ${departmentId}::int)) AS overdue,
        (SELECT avg(extract(epoch FROM ("acceptedAt" - "createdAt"))) FROM "Ticket"
           WHERE ("createdAt" AT TIME ZONE 'UTC') >= ${from} AND ("createdAt" AT TIME ZONE 'UTC') < ${to} AND "acceptedAt" IS NOT NULL AND (${departmentId}::int IS NULL OR "departmentId" = ${departmentId}::int)) AS avg_accept,
        (SELECT avg(extract(epoch FROM ("resolvedAt" - COALESCE("acceptedAt", "createdAt")))) FROM "Ticket"
           WHERE ("resolvedAt" AT TIME ZONE 'UTC') >= ${from} AND ("resolvedAt" AT TIME ZONE 'UTC') < ${to} AND (${departmentId}::int IS NULL OR "departmentId" = ${departmentId}::int)) AS avg_execution,
        (SELECT avg("managerRating") FROM "Ticket" WHERE "managerRating" IS NOT NULL
           AND ("closedAt" AT TIME ZONE 'UTC') >= ${from} AND ("closedAt" AT TIME ZONE 'UTC') < ${to} AND (${departmentId}::int IS NULL OR "departmentId" = ${departmentId}::int)) AS avg_rating,
        (SELECT 100.0 * count(*) FILTER (WHERE "resolvedAt" <= "dueAt") / NULLIF(count(*) FILTER (WHERE "dueAt" IS NOT NULL), 0)
           FROM "Ticket" WHERE "resolvedAt" IS NOT NULL AND ("resolvedAt" AT TIME ZONE 'UTC') >= ${from} AND ("resolvedAt" AT TIME ZONE 'UTC') < ${to} AND (${departmentId}::int IS NULL OR "departmentId" = ${departmentId}::int)) AS on_time_pct`);
    const current = await db.$queryRaw<{ status: string; n: bigint }[]>(
      Prisma.sql`SELECT status::text AS status, count(*) AS n FROM "Ticket" WHERE (${departmentId}::int IS NULL OR "departmentId" = ${departmentId}::int) GROUP BY status`,
    );
    const branches = await db.$queryRaw<{ name: string; n: bigint }[]>(Prisma.sql`
      SELECT b.name, count(*) AS n FROM "Ticket" t JOIN "Branch" b ON b.id = t."branchId"
      WHERE (t."createdAt" AT TIME ZONE 'UTC') >= ${from} AND (t."createdAt" AT TIME ZONE 'UTC') < ${to}
        AND (${departmentId}::int IS NULL OR t."departmentId" = ${departmentId}::int)
      GROUP BY b.name ORDER BY n DESC, b.name`);
    const departments = await db.$queryRaw<{ name: string; n: bigint }[]>(Prisma.sql`
      SELECT COALESCE(d.name, 'Не распределено') AS name, count(*) AS n
      FROM "Ticket" t LEFT JOIN "Department" d ON d.id = t."departmentId"
      WHERE (t."createdAt" AT TIME ZONE 'UTC') >= ${from} AND (t."createdAt" AT TIME ZONE 'UTC') < ${to}
        AND (${departmentId}::int IS NULL OR t."departmentId" = ${departmentId}::int)
      GROUP BY d.id, d.name ORDER BY n DESC, name`);
    const executors = await db.$queryRaw<{ name: string; n: bigint }[]>(Prisma.sql`
      SELECT u."displayName" AS name, count(*) AS n
      FROM "Ticket" t JOIN "User" u ON u.id = t."assignedExecutorId"
      WHERE (t."resolvedAt" AT TIME ZONE 'UTC') >= ${from} AND (t."resolvedAt" AT TIME ZONE 'UTC') < ${to}
        AND (${departmentId}::int IS NULL OR t."departmentId" = ${departmentId}::int)
      GROUP BY u.id, u."displayName" ORDER BY n DESC, name LIMIT 10`);
    const categories = await db.$queryRaw<{ name: string; n: bigint }[]>(Prisma.sql`
      SELECT c.name, count(*) AS n FROM "Ticket" t JOIN "TicketCategory" c ON c.id = t."categoryId"
      WHERE (t."createdAt" AT TIME ZONE 'UTC') >= ${from} AND (t."createdAt" AT TIME ZONE 'UTC') < ${to}
        AND (${departmentId}::int IS NULL OR t."departmentId" = ${departmentId}::int)
      GROUP BY c.id, c.name ORDER BY n DESC, c.name`);
    return {
      created: num(row?.created),
      closed: num(row?.closed),
      completed: num(row?.completed),
      active: num(row?.active),
      overdue: num(row?.overdue),
      avgAcceptSeconds: numOrNull(row?.avg_accept),
      avgExecutionSeconds: numOrNull(row?.avg_execution),
      avgQualityRating: numOrNull(row?.avg_rating),
      onTimePercent: numOrNull(row?.on_time_pct),
      current: Object.fromEntries(current.map((r) => [r.status, num(r.n)])),
      byBranch: branches.map((r) => ({ name: r.name, count: num(r.n) })),
      byDepartment: departments.map((r) => ({ name: r.name, count: num(r.n) })),
      byExecutor: executors.map((r) => ({ name: r.name, count: num(r.n) })),
      byCategory: categories.map((r) => ({ name: r.name, count: num(r.n) })),
    };
  }

  async byDay(db: Db, range: DateRange, tz: string): Promise<DayRow[]> {
    const lastDay = Prisma.sql`(${range.toDay}::date - 1)`;
    const rows = await db.$queryRaw<{ day: string; created: bigint; closed: bigint }[]>(Prisma.sql`
      SELECT to_char(d::date, 'YYYY-MM-DD') AS day,
        (SELECT count(*) FROM "Ticket" t
           WHERE ((t."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}::text)::date = d::date) AS created,
        (SELECT count(*) FROM "Ticket" t
           WHERE t."closedAt" IS NOT NULL AND ((t."closedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}::text)::date = d::date) AS closed
      FROM generate_series(${range.fromDay}::date, ${lastDay}, interval '1 day') AS d
      ORDER BY d`);
    return rows.map((r) => ({ day: r.day, created: num(r.created), closed: num(r.closed) }));
  }

  async byWeek(db: Db, weeks: number, todayDay: string, tz: string): Promise<WeekRow[]> {
    const rows = await db.$queryRaw<{ week_start: string; created: bigint; closed: bigint }[]>(Prisma.sql`
      SELECT to_char(w::date, 'YYYY-MM-DD') AS week_start,
        (SELECT count(*) FROM "Ticket" t
           WHERE date_trunc('week', (t."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}::text)::date = w::date) AS created,
        (SELECT count(*) FROM "Ticket" t
           WHERE t."closedAt" IS NOT NULL AND date_trunc('week', (t."closedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}::text)::date = w::date) AS closed
      FROM generate_series(
        date_trunc('week', ${todayDay}::date) - ((${weeks}::int - 1) * interval '1 week'),
        date_trunc('week', ${todayDay}::date),
        interval '1 week') AS w
      ORDER BY w`);
    return rows.map((r) => ({ weekStart: r.week_start, created: num(r.created), closed: num(r.closed) }));
  }

  /**
   * Сотрудники-исполнители. «Принял» — смена ASSIGNED→IN_PROGRESS в истории; «выполнил» — первый перевод заявки
   * в RESOLVED/CLOSED (одна заявка засчитывается одному человеку один раз). Время считается от создания заявки.
   */
  async employees(db: Db, range: DateRange, tz: string, onlyAdminId: number | null): Promise<EmployeeRow[]> {
    const { from, to } = this.bounds(range, tz);
    const rows = await db.$queryRaw<
      { id: number; name: string; accepted: bigint; avg_accept: number | null; done: bigint; avg_done: number | null; load: bigint }[]
    >(Prisma.sql`
      WITH accepted AS (
        SELECT h."changedBy" AS admin_id, count(*) AS n,
               avg(extract(epoch FROM (h."createdAt" - t."createdAt"))) AS avg_s
        FROM "TicketStatusHistory" h JOIN "Ticket" t ON t.id = h."ticketId"
        WHERE h."oldStatus" = 'ASSIGNED' AND h."newStatus" = 'IN_PROGRESS'
          AND (h."createdAt" AT TIME ZONE 'UTC') >= ${from} AND (h."createdAt" AT TIME ZONE 'UTC') < ${to}
        GROUP BY h."changedBy"
      ),
      first_done AS (
        SELECT DISTINCT ON (h."ticketId") h."ticketId", h."changedBy", h."createdAt" AS done_at, t."createdAt" AS ticket_created
        FROM "TicketStatusHistory" h JOIN "Ticket" t ON t.id = h."ticketId"
        WHERE h."newStatus" IN ('RESOLVED', 'CLOSED')
        ORDER BY h."ticketId", h."createdAt"
      ),
      done AS (
        SELECT "changedBy" AS admin_id, count(*) AS n,
               avg(extract(epoch FROM (done_at - ticket_created))) AS avg_s
        FROM first_done WHERE (done_at AT TIME ZONE 'UTC') >= ${from} AND (done_at AT TIME ZONE 'UTC') < ${to}
        GROUP BY "changedBy"
      ),
      load AS (
        SELECT "assignedExecutorId" AS admin_id, count(*) AS n FROM "Ticket"
        WHERE status IN ('ASSIGNED', 'IN_PROGRESS', 'WAITING_USER', 'POSTPONED', 'REVISION') AND "assignedExecutorId" IS NOT NULL
        GROUP BY "assignedExecutorId"
      )
      SELECT u.id, u."displayName" AS name,
             COALESCE(a.n, 0) AS accepted, a.avg_s AS avg_accept,
             COALESCE(d.n, 0) AS done, d.avg_s AS avg_done,
             COALESCE(l.n, 0) AS load
      FROM "User" u
      LEFT JOIN accepted a ON a.admin_id = u.id
      LEFT JOIN done d ON d.admin_id = u.id
      LEFT JOIN load l ON l.admin_id = u.id
      WHERE (u.role IN ('EXECUTOR', 'SUPERADMIN') OR a.n IS NOT NULL OR d.n IS NOT NULL OR l.n IS NOT NULL)
        AND (${onlyAdminId}::int IS NULL OR u.id = ${onlyAdminId}::int)
      ORDER BY COALESCE(d.n, 0) DESC, COALESCE(a.n, 0) DESC, u."displayName"`);
    return rows.map((r) => ({
      adminId: r.id,
      name: r.name,
      accepted: num(r.accepted),
      avgAcceptSeconds: numOrNull(r.avg_accept),
      done: num(r.done),
      avgDoneSeconds: numOrNull(r.avg_done),
      load: num(r.load),
    }));
  }

  async topRequesters(db: Db, range: DateRange, tz: string, limit: number): Promise<RequesterRow[]> {
    const { from, to } = this.bounds(range, tz);
    const rows = await db.$queryRaw<{ name: string; n: bigint }[]>(Prisma.sql`
      SELECT u."displayName" AS name, count(*) AS n
      FROM "Ticket" t JOIN "User" u ON u.id = t."userId"
      WHERE (t."createdAt" AT TIME ZONE 'UTC') >= ${from} AND (t."createdAt" AT TIME ZONE 'UTC') < ${to}
      GROUP BY u.id, u."displayName" ORDER BY n DESC, u."displayName" LIMIT ${limit}::int`);
    return rows.map((r) => ({ name: r.name, count: num(r.n) }));
  }
}

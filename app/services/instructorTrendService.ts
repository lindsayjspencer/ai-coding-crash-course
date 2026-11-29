import { and, eq, gte, lte, sql, type SQL } from "drizzle-orm";
import { db } from "~/db";
import { courses, enrollments, purchases } from "~/db/schema";

export type TrendInterval = "month" | "week";
export type TrendMeasure = "enrollments" | "sales";

const PERIOD_COUNT = 12;
const SQLITE_UTC_TIMESTAMP = "%Y-%m-%dT%H:%M:%fZ";

function getPeriodStart(date: Date, interval: TrendInterval) {
  const start = new Date(date.getTime());
  start.setUTCHours(0, 0, 0, 0);
  if (interval === "month") {
    start.setUTCDate(1);
  } else {
    const daysSinceMonday = (start.getUTCDay() + 6) % 7;
    start.setUTCDate(start.getUTCDate() - daysSinceMonday);
  }
  return start;
}

function shiftPeriod(start: Date, interval: TrendInterval, offset: number) {
  const shifted = new Date(start.getTime());
  if (interval === "month") {
    shifted.setUTCMonth(shifted.getUTCMonth() + offset);
  } else {
    shifted.setUTCDate(shifted.getUTCDate() + offset * 7);
  }
  return shifted;
}

function getDateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function getEnrollmentEntries(
  courseFilter: SQL | undefined,
  from: string,
  through: string
) {
  // A current learner/course pair belongs to the earliest of its enrollment dates.
  const firstEnrollment = sql<string>`min(strftime(${SQLITE_UTC_TIMESTAMP}, ${enrollments.enrolledAt}))`;
  return db
    .select({ date: firstEnrollment, value: sql<number>`1` })
    .from(enrollments)
    .innerJoin(courses, eq(courses.id, enrollments.courseId))
    .where(courseFilter)
    .groupBy(enrollments.courseId, enrollments.userId)
    .having(and(gte(firstEnrollment, from), lte(firstEnrollment, through)))
    .all();
}

function getSalesEntries(
  courseFilter: SQL | undefined,
  from: string,
  through: string
) {
  const purchasedAt = sql<string>`strftime(${SQLITE_UTC_TIMESTAMP}, ${purchases.createdAt})`;
  return db
    .select({ date: purchasedAt, value: purchases.amountPaid })
    .from(purchases)
    .innerJoin(courses, eq(courses.id, purchases.courseId))
    .where(and(courseFilter, gte(purchasedAt, from), lte(purchasedAt, through)))
    .all();
}

export function getInstructorTrend(
  instructorId: number,
  courseId: number | null,
  interval: TrendInterval,
  measure: TrendMeasure
) {
  const now = new Date();
  const currentStart = getPeriodStart(now, interval);
  const firstStart = shiftPeriod(currentStart, interval, 1 - PERIOD_COUNT);
  const buckets = new Map<string, number>();
  for (let index = 0; index < PERIOD_COUNT; index++) {
    buckets.set(getDateKey(shiftPeriod(firstStart, interval, index)), 0);
  }

  const courseFilter = and(
    eq(courses.instructorId, instructorId),
    courseId === null ? undefined : eq(courses.id, courseId)
  );
  const from = firstStart.toISOString();
  const through = now.toISOString();
  const entries =
    measure === "sales"
      ? getSalesEntries(courseFilter, from, through)
      : getEnrollmentEntries(courseFilter, from, through);

  for (const { date, value } of entries) {
    const key = getDateKey(getPeriodStart(new Date(date), interval));
    buckets.set(key, (buckets.get(key) ?? 0) + value);
  }

  return {
    interval,
    courseId,
    measure,
    buckets: Array.from(buckets, ([startDate, value]) => ({
      startDate,
      value,
    })),
  };
}

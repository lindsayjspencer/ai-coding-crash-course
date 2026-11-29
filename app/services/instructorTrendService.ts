import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db } from "~/db";
import { courses, enrollments } from "~/db/schema";

export type TrendInterval = "month" | "week";

const PERIOD_COUNT = 12;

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

export function getInstructorEnrollmentTrend(
  instructorId: number,
  courseId: number | null,
  interval: TrendInterval
) {
  const now = new Date();
  const currentStart = getPeriodStart(now, interval);
  const firstStart = shiftPeriod(currentStart, interval, 1 - PERIOD_COUNT);
  const buckets = new Map<string, number>();
  for (let index = 0; index < PERIOD_COUNT; index++) {
    buckets.set(getDateKey(shiftPeriod(firstStart, interval, index)), 0);
  }

  // A current learner/course pair belongs to the earliest of its enrollment dates.
  const firstEnrollment = sql<string>`min(strftime('%Y-%m-%dT%H:%M:%fZ', ${enrollments.enrolledAt}))`;
  const rows = db
    .select({ enrolledAt: firstEnrollment })
    .from(enrollments)
    .innerJoin(courses, eq(courses.id, enrollments.courseId))
    .where(
      and(
        eq(courses.instructorId, instructorId),
        courseId === null ? undefined : eq(courses.id, courseId)
      )
    )
    .groupBy(enrollments.courseId, enrollments.userId)
    .having(
      and(
        gte(firstEnrollment, firstStart.toISOString()),
        lte(firstEnrollment, now.toISOString())
      )
    )
    .all();

  for (const { enrolledAt } of rows) {
    const key = getDateKey(getPeriodStart(new Date(enrolledAt), interval));
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }

  return {
    interval,
    courseId,
    buckets: Array.from(buckets, ([startDate, value]) => ({
      startDate,
      value,
    })),
  };
}

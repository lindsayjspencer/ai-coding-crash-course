import {
  and,
  count,
  countDistinct,
  eq,
  gte,
  inArray,
  lte,
  sql,
} from "drizzle-orm";
import { db } from "~/db";
import {
  enrollments,
  LessonProgressStatus,
  lessonProgress,
  lessons,
  modules,
} from "~/db/schema";

export type EnrollmentCohort = "all" | "last-90-days";

function enrollmentCohortCondition(cohort: EnrollmentCohort, now: Date) {
  if (cohort === "all") return undefined;

  const ninetyDays = 90 * 24 * 60 * 60 * 1000;
  const cutoff = new Date(now.getTime() - ninetyDays).toISOString();
  return and(
    gte(enrollments.enrolledAt, cutoff),
    lte(enrollments.enrolledAt, now.toISOString())
  );
}

export function getCourseLessonAnalytics(
  courseId: number,
  cohort: EnrollmentCohort,
  now: Date
) {
  const eligibleLearners = db
    .selectDistinct({ userId: enrollments.userId })
    .from(enrollments)
    .where(
      and(
        eq(enrollments.courseId, courseId),
        enrollmentCohortCondition(cohort, now)
      )
    );

  const lessonStats = db
    .select({
      id: lessons.id,
      title: lessons.title,
      moduleTitle: modules.title,
      openedCount: countDistinct(lessonProgress.userId),
      completedCount: countDistinct(
        sql`case when ${lessonProgress.status} = ${LessonProgressStatus.Completed} then ${lessonProgress.userId} end`
      ),
    })
    .from(lessons)
    .innerJoin(modules, eq(modules.id, lessons.moduleId))
    .leftJoin(
      lessonProgress,
      and(
        eq(lessonProgress.lessonId, lessons.id),
        inArray(lessonProgress.userId, eligibleLearners)
      )
    )
    .where(eq(modules.courseId, courseId))
    .groupBy(lessons.id)
    .orderBy(modules.position, modules.id, lessons.position, lessons.id)
    .all();

  const enrollmentStats = db
    .select({ learnerCount: count() })
    .from(eligibleLearners.as("eligible_learners"))
    .get();

  return {
    learnerCount: enrollmentStats?.learnerCount ?? 0,
    lessons: lessonStats,
  };
}

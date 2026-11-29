import {
  and,
  count,
  countDistinct,
  eq,
  exists,
  gte,
  inArray,
  lte,
  sql,
} from "drizzle-orm";
import { db } from "~/db";
import { sqliteUtcTimestamp } from "~/db/sqlite-utc-timestamp";
import {
  enrollments,
  LessonProgressStatus,
  lessonProgress,
  lessons,
  modules,
  quizAttempts,
  quizzes,
} from "~/db/schema";

export type EnrollmentCohort = "all" | "last-90-days";

const enrolledAt = sqliteUtcTimestamp(enrollments.enrolledAt);

function enrollmentCohortCondition(cohort: EnrollmentCohort, now: Date) {
  if (cohort === "all") return undefined;

  const ninetyDays = 90 * 24 * 60 * 60 * 1000;
  const cutoff = new Date(now.getTime() - ninetyDays).toISOString();
  return and(gte(enrolledAt, cutoff), lte(enrolledAt, now.toISOString()));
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

export function getCourseQuizAnalytics(
  courseIds: number[],
  cohort: EnrollmentCohort,
  now: Date
) {
  const attemptedAt = sqliteUtcTimestamp(quizAttempts.attemptedAt);
  const eligibleEnrollment = db
    .select({ id: enrollments.id })
    .from(enrollments)
    .where(
      and(
        eq(enrollments.courseId, modules.courseId),
        eq(enrollments.userId, quizAttempts.userId),
        lte(enrolledAt, attemptedAt),
        enrollmentCohortCondition(cohort, now)
      )
    );

  const rankedAttempts = db.$with("ranked_attempts").as(
    db
      .select({
        quizId: quizAttempts.quizId,
        userId: quizAttempts.userId,
        passed: quizAttempts.passed,
        attemptRank: sql<number>`row_number() over (
          partition by ${quizAttempts.quizId}, ${quizAttempts.userId}
          order by ${attemptedAt}, ${quizAttempts.id}
        )`.as("attempt_rank"),
      })
      .from(quizAttempts)
      .innerJoin(quizzes, eq(quizzes.id, quizAttempts.quizId))
      .innerJoin(lessons, eq(lessons.id, quizzes.lessonId))
      .innerJoin(modules, eq(modules.id, lessons.moduleId))
      .where(
        and(inArray(modules.courseId, courseIds), exists(eligibleEnrollment))
      )
  );

  return db
    .with(rankedAttempts)
    .select({
      id: quizzes.id,
      title: quizzes.title,
      lessonTitle: lessons.title,
      courseId: modules.courseId,
      attemptedCount: countDistinct(rankedAttempts.userId),
      firstPassCount: countDistinct(
        sql`case when ${rankedAttempts.attemptRank} = 1 and ${rankedAttempts.passed} = 1 then ${rankedAttempts.userId} end`
      ),
      eventualPassCount: countDistinct(
        sql`case when ${rankedAttempts.passed} = 1 then ${rankedAttempts.userId} end`
      ),
    })
    .from(quizzes)
    .innerJoin(lessons, eq(lessons.id, quizzes.lessonId))
    .innerJoin(modules, eq(modules.id, lessons.moduleId))
    .leftJoin(rankedAttempts, eq(rankedAttempts.quizId, quizzes.id))
    .where(inArray(modules.courseId, courseIds))
    .groupBy(quizzes.id)
    .orderBy(
      modules.courseId,
      modules.position,
      modules.id,
      lessons.position,
      lessons.id,
      quizzes.id
    )
    .all();
}

export function getCourseFirstAttemptQuizStats(courseIds: number[]) {
  const statsByCourse = new Map<
    number,
    { firstPassCount: number; attemptedCount: number }
  >();

  for (const quiz of getCourseQuizAnalytics(courseIds, "all", new Date())) {
    const previous = statsByCourse.get(quiz.courseId);
    statsByCourse.set(quiz.courseId, {
      firstPassCount: (previous?.firstPassCount ?? 0) + quiz.firstPassCount,
      attemptedCount: (previous?.attemptedCount ?? 0) + quiz.attemptedCount,
    });
  }

  return statsByCourse;
}

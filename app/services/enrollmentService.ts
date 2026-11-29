import { eq, and, sql, countDistinct } from "drizzle-orm";
import { db } from "~/db";
import { sqliteUtcTimestamp } from "~/db/sqlite-utc-timestamp";
import {
  enrollments,
  courses,
  modules,
  lessons,
  lessonProgress,
  LessonProgressStatus,
} from "~/db/schema";

// ─── Enrollment Service ───
// Handles enrollment, unenrollment, duplicate prevention, and enrollment validation.
// Uses positional parameters (project convention).

export function getEnrollmentById(id: number) {
  return db.select().from(enrollments).where(eq(enrollments.id, id)).get();
}

export function getEnrollmentsByUser(userId: number) {
  return db
    .select()
    .from(enrollments)
    .where(eq(enrollments.userId, userId))
    .all();
}

export function getEnrollmentsByCourse(courseId: number) {
  return db
    .select()
    .from(enrollments)
    .where(eq(enrollments.courseId, courseId))
    .all();
}

export function getEnrollmentCountForCourse(courseId: number) {
  const result = db
    .select({ count: sql<number>`count(*)` })
    .from(enrollments)
    .where(eq(enrollments.courseId, courseId))
    .get();

  return result?.count ?? 0;
}

function calculateCompletionRate(
  completedCount: number,
  enrollmentCount: number
) {
  return enrollmentCount === 0
    ? null
    : Math.round((completedCount / enrollmentCount) * 100);
}

export function getInstructorEnrollmentStats(instructorId: number) {
  const now = new Date().toISOString();
  const startedAt = sqliteUtcTimestamp(enrollments.enrolledAt);
  const deadline = sqliteUtcTimestamp(enrollments.enrolledAt, "+30 days");
  const completedAt = sqliteUtcTimestamp(enrollments.completedAt);

  const ownedEnrollments = db
    .select({
      courseId: enrollments.courseId,
      userId: enrollments.userId,
      completedAt: enrollments.completedAt,
      startTime: startedAt.as("start_time"),
      deadline: deadline.as("deadline"),
      completionTime: completedAt.as("completion_time"),
    })
    .from(enrollments)
    .innerJoin(courses, eq(enrollments.courseId, courses.id))
    .where(eq(courses.instructorId, instructorId))
    .as("owned_enrollments");

  const total = db
    .select({ enrollmentCount: countDistinct(ownedEnrollments.userId) })
    .from(ownedEnrollments)
    .get();

  const courseCounts = db
    .select({
      courseId: ownedEnrollments.courseId,
      enrollmentCount: countDistinct(ownedEnrollments.userId),
      completedCount: countDistinct(sql`
        case when ${ownedEnrollments.completedAt} is not null
          then ${ownedEnrollments.userId} end
      `),
      eligibleWithin30Days: countDistinct(sql`
        case when ${ownedEnrollments.deadline} <= ${now}
          then ${ownedEnrollments.userId} end
      `),
      completedWithin30Days: countDistinct(sql`
        case when ${ownedEnrollments.deadline} <= ${now}
          and ${ownedEnrollments.completionTime}
            between ${ownedEnrollments.startTime} and ${ownedEnrollments.deadline}
          then ${ownedEnrollments.userId} end
      `),
    })
    .from(ownedEnrollments)
    .groupBy(ownedEnrollments.courseId)
    .all();

  let totalEnrollments = 0;
  let totalCompleted = 0;
  const statsByCourse = new Map<
    number,
    {
      enrollmentCount: number;
      completionRate: number | null;
      completionWithin30Days: { completedCount: number; eligibleCount: number };
    }
  >();
  for (const {
    courseId,
    enrollmentCount,
    completedCount,
    eligibleWithin30Days,
    completedWithin30Days,
  } of courseCounts) {
    totalEnrollments += enrollmentCount;
    totalCompleted += completedCount;
    statsByCourse.set(courseId, {
      enrollmentCount,
      completionRate: calculateCompletionRate(completedCount, enrollmentCount),
      completionWithin30Days: {
        completedCount: completedWithin30Days,
        eligibleCount: eligibleWithin30Days,
      },
    });
  }

  return {
    enrollmentCount: total?.enrollmentCount ?? 0,
    completionRate: calculateCompletionRate(totalCompleted, totalEnrollments),
    statsByCourse,
  };
}

export function findEnrollment(userId: number, courseId: number) {
  return db
    .select()
    .from(enrollments)
    .where(
      and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId))
    )
    .get();
}

export function isUserEnrolled(userId: number, courseId: number) {
  return !!findEnrollment(userId, courseId);
}

export function enrollUser(
  userId: number,
  courseId: number,
  sendEmail: boolean,
  skipValidation: boolean
) {
  if (!skipValidation) {
    // Check if already enrolled
    const existing = findEnrollment(userId, courseId);
    if (existing) {
      throw new Error("User is already enrolled in this course");
    }

    // Check that the course exists
    const course = db
      .select()
      .from(courses)
      .where(eq(courses.id, courseId))
      .get();
    if (!course) {
      throw new Error("Course not found");
    }
  }

  const enrollment = db
    .insert(enrollments)
    .values({ userId, courseId })
    .returning()
    .get();

  // sendEmail parameter accepted but not implemented (no email service — PRD out of scope)
  if (sendEmail) {
    // Would send welcome email here
  }

  return enrollment;
}

export function unenrollUser(userId: number, courseId: number) {
  const existing = findEnrollment(userId, courseId);
  if (!existing) {
    throw new Error("User is not enrolled in this course");
  }

  return db
    .delete(enrollments)
    .where(
      and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId))
    )
    .returning()
    .get();
}

export function markEnrollmentComplete(
  userId: number,
  courseId: number,
  completedAt = new Date().toISOString()
) {
  return db
    .update(enrollments)
    .set({
      completedAt: sql`coalesce(${enrollments.completedAt}, ${completedAt})`,
    })
    .where(
      and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId))
    )
    .returning()
    .get();
}

export function getUserEnrolledCourses(userId: number) {
  return db
    .select({
      enrollmentId: enrollments.id,
      courseId: enrollments.courseId,
      enrolledAt: enrollments.enrolledAt,
      completedAt: enrollments.completedAt,
      courseTitle: courses.title,
      courseSlug: courses.slug,
      courseDescription: courses.description,
      coverImageUrl: courses.coverImageUrl,
    })
    .from(enrollments)
    .innerJoin(courses, eq(enrollments.courseId, courses.id))
    .where(eq(enrollments.userId, userId))
    .all();
}

export function getCourseEnrolledStudents(courseId: number) {
  return db
    .select({
      enrollmentId: enrollments.id,
      userId: enrollments.userId,
      enrolledAt: enrollments.enrolledAt,
      completedAt: enrollments.completedAt,
    })
    .from(enrollments)
    .where(eq(enrollments.courseId, courseId))
    .all();
}

import { RouterContextProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  CourseStatus,
  courses,
  enrollments,
  LessonProgressStatus,
  lessonProgress,
  lessons,
  modules,
  quizAttempts,
  quizzes,
  UserRole,
  users,
} from "~/db/schema";
import { eq } from "drizzle-orm";
import { setCurrentUserId } from "~/lib/session";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import { loader } from "./instructor.$courseId.analytics";

async function loadAnalytics(
  userId: number | undefined,
  courseId = String(base.course.id),
  search = ""
) {
  const url = new URL(
    `http://localhost/instructor/${courseId}/analytics${search}`
  );
  const request = new Request(url);
  if (userId !== undefined) {
    request.headers.set("Cookie", await setCurrentUserId(request, userId));
  }

  return loader({
    request,
    url,
    pattern: "/instructor/:courseId/analytics",
    params: { courseId },
    context: new RouterContextProvider(),
  });
}

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
});

afterEach(() => {
  vi.useRealTimers();
  testDb.$client.close();
});

it("restricts analytics to the instructor who owns the course", async () => {
  const [otherInstructor, admin] = testDb
    .insert(users)
    .values([
      {
        name: "Other instructor",
        email: "other@example.com",
        role: UserRole.Instructor,
      },
      { name: "Admin", email: "admin@example.com", role: UserRole.Admin },
    ])
    .returning()
    .all();

  await expect(loadAnalytics(undefined)).rejects.toMatchObject({
    init: { status: 401 },
  });
  for (const userId of [base.user.id, otherInstructor.id, admin.id]) {
    await expect(loadAnalytics(userId)).rejects.toMatchObject({
      init: { status: 403 },
    });
  }
  await expect(loadAnalytics(base.instructor.id, "1x")).rejects.toMatchObject({
    init: { status: 400 },
  });
  await expect(loadAnalytics(base.instructor.id, "999")).rejects.toMatchObject({
    init: { status: 404 },
  });
});

it("shows opened and completed learners per lesson in the archived course's curriculum order", async () => {
  testDb
    .update(courses)
    .set({ status: CourseStatus.Archived })
    .where(eq(courses.id, base.course.id))
    .run();
  const [laterModule, firstModule] = testDb
    .insert(modules)
    .values([
      { courseId: base.course.id, title: "Later module", position: 2 },
      { courseId: base.course.id, title: "First module", position: 1 },
    ])
    .returning()
    .all();
  const [laterLesson, secondLesson, firstLesson] = testDb
    .insert(lessons)
    .values([
      { moduleId: laterModule.id, title: "Later module lesson", position: 1 },
      { moduleId: firstModule.id, title: "Second lesson", position: 2 },
      { moduleId: firstModule.id, title: "First lesson", position: 1 },
    ])
    .returning()
    .all();
  const [skippingLearner, unenrolledLearner] = testDb
    .insert(users)
    .values([
      {
        name: "Skipping learner",
        email: "skips@example.com",
        role: UserRole.Student,
      },
      {
        name: "Unenrolled learner",
        email: "unenrolled@example.com",
        role: UserRole.Student,
      },
    ])
    .returning()
    .all();
  testDb
    .insert(enrollments)
    .values([
      { courseId: base.course.id, userId: base.user.id },
      { courseId: base.course.id, userId: base.user.id },
      { courseId: base.course.id, userId: skippingLearner.id },
    ])
    .run();
  testDb
    .insert(lessonProgress)
    .values([
      {
        lessonId: firstLesson.id,
        userId: base.user.id,
        status: LessonProgressStatus.InProgress,
      },
      {
        lessonId: firstLesson.id,
        userId: base.user.id,
        status: LessonProgressStatus.InProgress,
      },
      {
        lessonId: firstLesson.id,
        userId: unenrolledLearner.id,
        status: LessonProgressStatus.Completed,
      },
      {
        lessonId: laterLesson.id,
        userId: base.user.id,
        status: LessonProgressStatus.InProgress,
      },
      {
        lessonId: laterLesson.id,
        userId: skippingLearner.id,
        status: LessonProgressStatus.Completed,
      },
    ])
    .run();

  await expect(loadAnalytics(base.instructor.id)).resolves.toMatchObject({
    course: { id: base.course.id },
    cohort: "all",
    learnerCount: 2,
    lessons: [
      {
        id: firstLesson.id,
        moduleTitle: "First module",
        openedCount: 1,
        completedCount: 0,
      },
      {
        id: secondLesson.id,
        moduleTitle: "First module",
        openedCount: 0,
        completedCount: 0,
      },
      {
        id: laterLesson.id,
        moduleTitle: "Later module",
        openedCount: 2,
        completedCount: 1,
      },
    ],
  });
});

it("includes the 90-day enrollment boundary and excludes enrollments outside the window", async () => {
  vi.setSystemTime(new Date("2026-04-01T12:00:00.000Z"));
  const [olderLearner, futureLearner] = testDb
    .insert(users)
    .values([
      {
        name: "Older learner",
        email: "older@example.com",
        role: UserRole.Student,
      },
      {
        name: "Future learner",
        email: "future@example.com",
        role: UserRole.Student,
      },
    ])
    .returning()
    .all();
  const module = testDb
    .insert(modules)
    .values({ courseId: base.course.id, title: "Start here", position: 1 })
    .returning()
    .get();
  const lesson = testDb
    .insert(lessons)
    .values({ moduleId: module.id, title: "Welcome", position: 1 })
    .returning()
    .get();
  testDb
    .insert(enrollments)
    .values([
      {
        courseId: base.course.id,
        userId: base.user.id,
        enrolledAt: "2026-01-01T12:00:00.000Z",
      },
      {
        courseId: base.course.id,
        userId: olderLearner.id,
        enrolledAt: "2026-01-01T11:59:59.999Z",
      },
      {
        courseId: base.course.id,
        userId: futureLearner.id,
        enrolledAt: "2026-04-01T12:00:00.001Z",
      },
    ])
    .run();
  testDb
    .insert(lessonProgress)
    .values([
      {
        lessonId: lesson.id,
        userId: base.user.id,
        status: LessonProgressStatus.InProgress,
      },
      {
        lessonId: lesson.id,
        userId: olderLearner.id,
        status: LessonProgressStatus.Completed,
      },
      {
        lessonId: lesson.id,
        userId: futureLearner.id,
        status: LessonProgressStatus.InProgress,
      },
    ])
    .run();

  await expect(
    loadAnalytics(
      base.instructor.id,
      String(base.course.id),
      "?cohort=last-90-days"
    )
  ).resolves.toMatchObject({
    cohort: "last-90-days",
    learnerCount: 1,
    lessons: [{ id: lesson.id, openedCount: 1, completedCount: 0 }],
  });
});

it("returns an empty lesson list and zero learners for a course with no activity or curriculum", async () => {
  await expect(loadAnalytics(base.instructor.id)).resolves.toMatchObject({
    cohort: "all",
    learnerCount: 0,
    lessons: [],
    quizzes: [],
  });
});

it("uses timestamp and ID to count first passes and counts successful retries", async () => {
  const [retrying, passing, unenrolled] = testDb
    .insert(users)
    .values([
      {
        name: "Retrying learner",
        email: "retrying@example.com",
        role: UserRole.Student,
      },
      {
        name: "Passing learner",
        email: "passing@example.com",
        role: UserRole.Student,
      },
      {
        name: "Unenrolled learner",
        email: "unenrolled@example.com",
        role: UserRole.Student,
      },
    ])
    .returning()
    .all();
  const module = testDb
    .insert(modules)
    .values({ courseId: base.course.id, title: "Practice", position: 1 })
    .returning()
    .get();
  const [laterLesson, firstLesson] = testDb
    .insert(lessons)
    .values([
      { moduleId: module.id, title: "Later lesson", position: 2 },
      { moduleId: module.id, title: "First lesson", position: 1 },
    ])
    .returning()
    .all();
  const [unattempted, attempted] = testDb
    .insert(quizzes)
    .values([
      {
        lessonId: laterLesson.id,
        title: "Unattempted quiz",
        passingScore: 0.8,
      },
      { lessonId: firstLesson.id, title: "Practice quiz", passingScore: 0.8 },
    ])
    .returning()
    .all();
  const enrolledAt = "2026-01-01T12:00:00.000Z";
  testDb
    .insert(enrollments)
    .values([
      { courseId: base.course.id, userId: retrying.id, enrolledAt },
      { courseId: base.course.id, userId: retrying.id, enrolledAt },
      { courseId: base.course.id, userId: passing.id, enrolledAt },
    ])
    .run();
  const firstAttempt = "2026-01-02T12:00:00.000Z";
  const laterAttempt = "2026-01-03T12:00:00.000Z";
  testDb
    .insert(quizAttempts)
    .values([
      {
        quizId: attempted.id,
        userId: retrying.id,
        attemptedAt: laterAttempt,
        passed: true,
        score: 1,
      },
      {
        quizId: attempted.id,
        userId: retrying.id,
        attemptedAt: firstAttempt,
        passed: false,
        score: 1,
      },
      {
        quizId: attempted.id,
        userId: retrying.id,
        attemptedAt: firstAttempt,
        passed: true,
        score: 1,
      },
      {
        quizId: attempted.id,
        userId: passing.id,
        attemptedAt: firstAttempt,
        passed: true,
        score: 0.5,
      },
      {
        quizId: attempted.id,
        userId: unenrolled.id,
        attemptedAt: firstAttempt,
        passed: true,
        score: 1,
      },
    ])
    .run();

  await expect(loadAnalytics(base.instructor.id)).resolves.toMatchObject({
    quizzes: [
      {
        id: attempted.id,
        lessonTitle: "First lesson",
        attemptedCount: 2,
        firstPassCount: 1,
        eventualPassCount: 2,
      },
      {
        id: unattempted.id,
        lessonTitle: "Later lesson",
        attemptedCount: 0,
        firstPassCount: 0,
        eventualPassCount: 0,
      },
    ],
  });
});

it("uses the selected enrollment to exclude earlier attempts and show a measured zero", async () => {
  vi.setSystemTime(new Date("2026-04-01T12:00:00.000Z"));
  const [older, reenrolled] = testDb
    .insert(users)
    .values([
      {
        name: "Older learner",
        email: "older@example.com",
        role: UserRole.Student,
      },
      {
        name: "Reenrolled learner",
        email: "reenrolled@example.com",
        role: UserRole.Student,
      },
    ])
    .returning()
    .all();
  const mod = testDb
    .insert(modules)
    .values({ courseId: base.course.id, title: "Practice", position: 1 })
    .returning()
    .get();
  const lesson = testDb
    .insert(lessons)
    .values({ moduleId: mod.id, title: "Practice", position: 1 })
    .returning()
    .get();
  const quiz = testDb
    .insert(quizzes)
    .values({ lessonId: lesson.id, title: "Practice quiz", passingScore: 0.8 })
    .returning()
    .get();

  const courseId = base.course.id;
  const cohortBoundary = "2026-01-01T12:00:00.000Z";
  const beforeCohort = "2026-01-01T11:59:59.999Z";
  testDb
    .insert(enrollments)
    .values([
      { courseId, userId: base.user.id, enrolledAt: cohortBoundary },
      { courseId, userId: older.id, enrolledAt: beforeCohort },
      { courseId, userId: reenrolled.id, enrolledAt: beforeCohort },
      {
        courseId,
        userId: reenrolled.id,
        enrolledAt: "2026-01-02T12:00:00.000Z",
      },
    ])
    .run();
  testDb
    .insert(quizAttempts)
    .values([
      {
        quizId: quiz.id,
        userId: base.user.id,
        attemptedAt: beforeCohort,
        passed: true,
        score: 1,
      },
      {
        quizId: quiz.id,
        userId: base.user.id,
        attemptedAt: cohortBoundary,
        passed: false,
        score: 0.6,
      },
      {
        quizId: quiz.id,
        userId: older.id,
        attemptedAt: cohortBoundary,
        passed: true,
        score: 1,
      },
      {
        quizId: quiz.id,
        userId: reenrolled.id,
        attemptedAt: cohortBoundary,
        passed: true,
        score: 1,
      },
    ])
    .run();

  await expect(loadAnalytics(base.instructor.id)).resolves.toMatchObject({
    quizzes: [
      {
        id: quiz.id,
        attemptedCount: 3,
        firstPassCount: 2,
        eventualPassCount: 2,
      },
    ],
  });
  await expect(
    loadAnalytics(base.instructor.id, String(courseId), "?cohort=last-90-days")
  ).resolves.toMatchObject({
    learnerCount: 2,
    quizzes: [
      {
        id: quiz.id,
        attemptedCount: 1,
        firstPassCount: 0,
        eventualPassCount: 0,
      },
    ],
  });
});

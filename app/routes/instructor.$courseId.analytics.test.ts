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
  });
});

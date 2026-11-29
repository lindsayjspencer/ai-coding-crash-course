import { RouterContextProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  CourseStatus,
  courses,
  enrollments,
  lessons,
  modules,
  purchases,
  quizAttempts,
  quizzes,
  UserRole,
  users,
} from "~/db/schema";
import { setCurrentUserId } from "~/lib/session";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import { loader } from "./instructor";
import { redeemCoupon } from "~/services/couponService";
import { createTeamPurchase } from "~/services/purchaseService";

async function loadMyCourses(userId?: number, search = "") {
  const url = new URL(`http://localhost/instructor${search}`);
  const request = new Request(url);
  if (userId !== undefined) {
    request.headers.set("Cookie", await setCurrentUserId(request, userId));
  }
  return loader({
    request,
    url,
    pattern: "/instructor",
    params: {},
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

it("counts distinct students and weights completion by enrollment across owned courses", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-03T13:30:00.500Z"));
  const enrolledAt = "2026-01-01T00:00:00.000Z";

  const [otherInstructor, archivedStudent, otherStudent] = testDb
    .insert(users)
    .values([
      {
        name: "Other Instructor",
        email: "other@example.com",
        role: UserRole.Instructor,
      },
      {
        name: "Archived Student",
        email: "archived@example.com",
        role: UserRole.Student,
      },
      {
        name: "Other Student",
        email: "student@example.com",
        role: UserRole.Student,
      },
    ])
    .returning()
    .all();
  const [archivedCourse, otherCourse] = testDb
    .insert(courses)
    .values([
      {
        title: "Archived Course",
        slug: "archived-course",
        description: "An archived course",
        salesCopy: "Archived course sales copy",
        instructorId: base.instructor.id,
        categoryId: base.category.id,
        status: CourseStatus.Archived,
      },
      {
        title: "Other Instructor's Course",
        slug: "other-course",
        description: "Another instructor's course",
        salesCopy: "Other course sales copy",
        instructorId: otherInstructor.id,
        categoryId: base.category.id,
        status: CourseStatus.Published,
      },
    ])
    .returning()
    .all();

  testDb
    .insert(enrollments)
    .values([
      {
        courseId: base.course.id,
        userId: base.user.id,
        enrolledAt,
        completedAt: "2026-01-02T00:00:00.000Z",
      },
      { courseId: base.course.id, userId: base.user.id },
      { courseId: archivedCourse.id, userId: base.user.id, enrolledAt },
      { courseId: archivedCourse.id, userId: archivedStudent.id, enrolledAt },
      {
        courseId: otherCourse.id,
        userId: otherStudent.id,
        enrolledAt,
        completedAt: "2026-01-02T00:00:00.000Z",
      },
    ])
    .run();

  const dashboard = await loadMyCourses(base.instructor.id);
  expect(dashboard).toMatchObject({
    overview: { enrollmentCount: 2, completionRate: 33 },
    courses: expect.arrayContaining([
      expect.objectContaining({
        id: base.course.id,
        enrollmentCount: 1,
        completionRate: 100,
      }),
      expect.objectContaining({
        id: archivedCourse.id,
        enrollmentCount: 2,
        completionRate: 0,
        completionWithin30Days: { completedCount: 0, eligibleCount: 2 },
      }),
    ]),
  });
  expect(dashboard.courses).toHaveLength(2);

  const otherDashboard = await loadMyCourses(otherInstructor.id);
  expect(otherDashboard).toMatchObject({
    overview: { enrollmentCount: 1, completionRate: 100 },
    courses: [
      {
        id: otherCourse.id,
        enrollmentCount: 1,
        completionRate: 100,
        completionWithin30Days: { completedCount: 1, eligibleCount: 1 },
      },
    ],
  });
});

it("counts distinct learners who have had 30 days to finish and completed within that window", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-03T13:30:00.500Z"));

  const [lateStudent, recentStudent, invalidStudent] = testDb
    .insert(users)
    .values([
      { name: "Late", email: "late@example.com", role: UserRole.Student },
      { name: "Recent", email: "recent@example.com", role: UserRole.Student },
      { name: "Invalid", email: "invalid@example.com", role: UserRole.Student },
    ])
    .returning()
    .all();
  const enrolledAt = "2026-02-01T13:30:00.500Z";
  const completedAt = "2026-03-03T13:30:00.500Z";

  testDb.insert(enrollments).values([
    { courseId: base.course.id, userId: base.user.id, enrolledAt, completedAt },
    { courseId: base.course.id, userId: base.user.id, enrolledAt },
    {
      courseId: base.course.id,
      userId: lateStudent.id,
      enrolledAt: "2026-02-01T13:30:00.499Z",
      completedAt,
    },
    {
      courseId: base.course.id,
      userId: recentStudent.id,
      enrolledAt: "2026-02-01T13:30:00.501Z",
      completedAt,
    },
    {
      courseId: base.course.id,
      userId: invalidStudent.id,
      enrolledAt,
      completedAt: "2026-02-01T13:30:00.499Z",
    },
  ]).run();

  await expect(loadMyCourses(base.instructor.id)).resolves.toMatchObject({
    overview: { enrollmentCount: 4, completionRate: 100 },
    courses: [
      {
        id: base.course.id,
        enrollmentCount: 4,
        completionRate: 100,
        completionWithin30Days: { completedCount: 1, eligibleCount: 3 },
      },
    ],
  });
});

it("reports recorded sales for the instructor's courses, including archived courses", async () => {
  const otherInstructor = testDb
    .insert(users)
    .values({
      name: "Other Instructor",
      email: "other@example.com",
      role: UserRole.Instructor,
    })
    .returning()
    .get();
  const [archivedCourse, otherCourse] = testDb
    .insert(courses)
    .values([
      {
        title: "Archived Course",
        slug: "archived-course",
        description: "An archived course",
        salesCopy: "Archived course sales copy",
        instructorId: base.instructor.id,
        categoryId: base.category.id,
        status: CourseStatus.Archived,
        price: 10_000,
      },
      {
        title: "Other Course",
        slug: "other-course",
        description: "Another instructor's course",
        salesCopy: "Other course sales copy",
        instructorId: otherInstructor.id,
        categoryId: base.category.id,
        status: CourseStatus.Published,
      },
    ])
    .returning()
    .all();

  // Two discounted purchases of the same amount, with no enrollments.
  testDb
    .insert(purchases)
    .values([
      { courseId: archivedCourse.id, userId: base.user.id, amountPaid: 2_500, country: "IN" },
      { courseId: archivedCourse.id, userId: otherInstructor.id, amountPaid: 2_500, country: "IN" },
      { courseId: otherCourse.id, userId: base.user.id, amountPaid: 9_999 },
    ])
    .run();
  const { coupons } = createTeamPurchase(base.user.id, base.course.id, 12_345, null, 3);
  expect(redeemCoupon(coupons[0].code, base.user.id, "US").ok).toBe(true);

  const dashboard = await loadMyCourses(base.instructor.id);
  expect(dashboard).toMatchObject({ overview: { salesCents: 17_345 } });
  expect(dashboard.courses.map(({ id, salesCents }) => [id, salesCents])).toEqual(
    expect.arrayContaining([
      [base.course.id, 12_345],
      [archivedCourse.id, 5_000],
    ])
  );
  expect(dashboard.courses).toHaveLength(2);
});

it("pools first attempts across owned quizzes and separately averages each best score", async () => {
  const [secondStudent, otherInstructor] = testDb
    .insert(users)
    .values([
      { name: "Second Student", email: "second@example.com", role: UserRole.Student },
      { name: "Other Instructor", email: "other@example.com", role: UserRole.Instructor },
    ])
    .returning()
    .all();
  const [archivedCourse, otherCourse] = testDb
    .insert(courses)
    .values([
      {
        title: "Archived Course",
        slug: "archived-course",
        description: "An archived course",
        salesCopy: "Archived course sales copy",
        instructorId: base.instructor.id,
        categoryId: base.category.id,
        status: CourseStatus.Archived,
      },
      {
        title: "Other Course",
        slug: "other-course",
        description: "Another instructor's course",
        salesCopy: "Other course sales copy",
        instructorId: otherInstructor.id,
        categoryId: base.category.id,
        status: CourseStatus.Published,
      },
    ])
    .returning()
    .all();

  function createQuizForCourse(courseId: number, title: string) {
    const module = testDb
      .insert(modules)
      .values({ courseId, title, position: 1 })
      .returning()
      .get();
    const lesson = testDb
      .insert(lessons)
      .values({ moduleId: module.id, title, position: 1 })
      .returning()
      .get();
    return testDb
      .insert(quizzes)
      .values({ lessonId: lesson.id, title, passingScore: 0.7 })
      .returning()
      .get();
  }

  const publishedQuiz = createQuizForCourse(base.course.id, "First quiz");
  const secondQuiz = createQuizForCourse(base.course.id, "Second quiz");
  const archivedQuiz = createQuizForCourse(archivedCourse.id, "Archived quiz");
  createQuizForCourse(archivedCourse.id, "Unattempted quiz");
  const otherQuiz = createQuizForCourse(otherCourse.id, "Other quiz");

  const enrolledAt = "2025-12-31T00:00:00.000Z";
  const attemptedAt = "2026-01-01T00:00:00.000Z";
  testDb
    .insert(enrollments)
    .values([
      { courseId: base.course.id, userId: base.user.id, enrolledAt },
      { courseId: base.course.id, userId: base.user.id, enrolledAt },
      { courseId: base.course.id, userId: secondStudent.id, enrolledAt },
      { courseId: archivedCourse.id, userId: base.user.id, enrolledAt },
      { courseId: otherCourse.id, userId: secondStudent.id, enrolledAt },
    ])
    .run();
  testDb
    .insert(quizAttempts)
    .values([
      {
        quizId: publishedQuiz.id,
        userId: base.user.id,
        score: 0.75,
        passed: true,
        attemptedAt: "2026-01-02T00:00:00.000Z",
      },
      {
        quizId: publishedQuiz.id,
        userId: base.user.id,
        score: 0.5,
        passed: false,
        attemptedAt: "2026-01-03T00:00:00.000Z",
      },
      { quizId: publishedQuiz.id, userId: base.user.id, score: 0.5, passed: false, attemptedAt },
      { quizId: publishedQuiz.id, userId: secondStudent.id, score: 0, passed: false, attemptedAt },
      { quizId: secondQuiz.id, userId: base.user.id, score: 0.375, passed: true, attemptedAt },
      { quizId: archivedQuiz.id, userId: base.user.id, score: 0.25, passed: false, attemptedAt },
      { quizId: archivedQuiz.id, userId: secondStudent.id, score: 1, passed: true, attemptedAt },
      { quizId: otherQuiz.id, userId: secondStudent.id, score: 1, passed: true, attemptedAt },
    ])
    .run();

  const dashboard = await loadMyCourses(base.instructor.id);
  expect(dashboard).toMatchObject({
    overview: { averageQuizScore: 0.34375 },
    courses: expect.arrayContaining([
      expect.objectContaining({
        id: base.course.id,
        averageQuizScore: 0.375,
        firstAttemptQuizPass: { firstPassCount: 1, attemptedCount: 3 },
      }),
      expect.objectContaining({
        id: archivedCourse.id,
        averageQuizScore: 0.25,
        firstAttemptQuizPass: { firstPassCount: 0, attemptedCount: 1 },
      }),
    ]),
  });
  expect(dashboard.courses).toHaveLength(2);
  await expect(loadMyCourses(otherInstructor.id)).resolves.toMatchObject({
    courses: [
      {
        id: otherCourse.id,
        firstAttemptQuizPass: { firstPassCount: 1, attemptedCount: 1 },
      },
    ],
  });
});

it("returns zero students and sales and no quiz average for an empty course", async () => {
  await expect(loadMyCourses(base.instructor.id)).resolves.toMatchObject({
    overview: { enrollmentCount: 0, salesCents: 0, completionRate: null, averageQuizScore: null },
    courses: [
      {
        id: base.course.id,
        enrollmentCount: 0,
        salesCents: 0,
        completionRate: null,
        averageQuizScore: null,
        completionWithin30Days: { completedCount: 0, eligibleCount: 0 },
        firstAttemptQuizPass: { firstPassCount: 0, attemptedCount: 0 },
      },
    ],
  });
});

it("returns zero students and sales for an instructor with no courses", async () => {
  const instructor = testDb
    .insert(users)
    .values({
      name: "New Instructor",
      email: "new@example.com",
      role: UserRole.Instructor,
    })
    .returning()
    .get();

  await expect(loadMyCourses(instructor.id)).resolves.toMatchObject({
    overview: { enrollmentCount: 0, salesCents: 0, completionRate: null, averageQuizScore: null },
    courses: [],
    trend: {
      courseId: null,
      interval: "month",
      buckets: Array.from({ length: 12 }, () => expect.objectContaining({ value: 0 })),
    },
  });
});

it("shows 12 UTC calendar months, including quiet months and the current partial month", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-14T12:00:00.000Z"));

  const [oldStudent, januaryStudent, futureStudent] = testDb
    .insert(users)
    .values([
      { name: "Old", email: "old@example.com", role: UserRole.Student },
      { name: "January", email: "january@example.com", role: UserRole.Student },
      { name: "Future", email: "future@example.com", role: UserRole.Student },
    ])
    .returning()
    .all();
  testDb
    .insert(enrollments)
    .values([
      {
        courseId: base.course.id,
        userId: oldStudent.id,
        enrolledAt: "2025-01-31T23:59:59.999Z",
      },
      {
        courseId: base.course.id,
        userId: base.user.id,
        enrolledAt: "2025-02-01T00:00:00.000Z",
      },
      {
        courseId: base.course.id,
        userId: base.user.id,
        enrolledAt: "2025-03-01T00:00:00.000Z",
      },
      {
        courseId: base.course.id,
        userId: januaryStudent.id,
        enrolledAt: "2026-01-14T12:00:00.000Z",
      },
      {
        courseId: base.course.id,
        userId: futureStudent.id,
        enrolledAt: "2026-01-15T00:00:00.000Z",
      },
    ])
    .run();

  const { trend } = await loadMyCourses(base.instructor.id);
  expect(trend).toEqual({
    measure: "enrollments",
    interval: "month",
    courseId: null,
    buckets: [
      { startDate: "2025-02-01", value: 1 },
      { startDate: "2025-03-01", value: 0 },
      { startDate: "2025-04-01", value: 0 },
      { startDate: "2025-05-01", value: 0 },
      { startDate: "2025-06-01", value: 0 },
      { startDate: "2025-07-01", value: 0 },
      { startDate: "2025-08-01", value: 0 },
      { startDate: "2025-09-01", value: 0 },
      { startDate: "2025-10-01", value: 0 },
      { startDate: "2025-11-01", value: 0 },
      { startDate: "2025-12-01", value: 0 },
      { startDate: "2026-01-01", value: 1 },
    ],
  });
});

it("counts each course enrollment in Monday-start weeks and filters to an owned archived course", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-14T12:00:00.000Z"));

  const [otherInstructor, secondStudent, earlyStudent] = testDb
    .insert(users)
    .values([
      { name: "Other Instructor", email: "other@example.com", role: UserRole.Instructor },
      { name: "Second Student", email: "second@example.com", role: UserRole.Student },
      { name: "Early Student", email: "early@example.com", role: UserRole.Student },
    ])
    .returning()
    .all();
  const [archivedCourse, foreignCourse] = testDb
    .insert(courses)
    .values([
      {
        title: "Archived Course",
        slug: "archived-course",
        description: "An archived course",
        salesCopy: "Archived course sales copy",
        instructorId: base.instructor.id,
        categoryId: base.category.id,
        status: CourseStatus.Archived,
      },
      {
        title: "Other Course",
        slug: "other-course",
        description: "Another instructor's course",
        salesCopy: "Other course sales copy",
        instructorId: otherInstructor.id,
        categoryId: base.category.id,
        status: CourseStatus.Published,
      },
    ])
    .returning()
    .all();

  testDb.insert(enrollments).values([
    {
      courseId: base.course.id,
      userId: earlyStudent.id,
      enrolledAt: "2025-10-26T23:59:59.999Z",
    },
    {
      courseId: base.course.id,
      userId: secondStudent.id,
      enrolledAt: "2025-10-27T00:00:00.000Z",
    },
    {
      courseId: base.course.id,
      userId: base.user.id,
      enrolledAt: "2026-01-11T23:59:59.999Z",
    },
    {
      courseId: archivedCourse.id,
      userId: secondStudent.id,
      enrolledAt: "2026-01-11T23:59:59.999Z",
    },
    {
      courseId: archivedCourse.id,
      userId: base.user.id,
      enrolledAt: "2026-01-12T00:00:00.000Z",
    },
    {
      courseId: foreignCourse.id,
      userId: earlyStudent.id,
      enrolledAt: "2026-01-12T00:00:00.000Z",
    },
  ]).run();

  const allCourses = await loadMyCourses(base.instructor.id, "?interval=week");
  expect(allCourses.trend).toMatchObject({ interval: "week", courseId: null });
  expect(allCourses.trend.buckets).toHaveLength(12);
  expect(allCourses.trend.buckets[0]).toEqual({ startDate: "2025-10-27", value: 1 });
  expect(allCourses.trend.buckets.slice(-3)).toEqual([
    { startDate: "2025-12-29", value: 0 },
    { startDate: "2026-01-05", value: 2 },
    { startDate: "2026-01-12", value: 1 },
  ]);

  const archived = await loadMyCourses(
    base.instructor.id,
    `?interval=week&courseId=${archivedCourse.id}`,
  );
  expect(archived.trend.courseId).toBe(archivedCourse.id);
  expect(archived.trend.buckets.map(({ value }) => value)).toEqual([
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1,
  ]);

  const other = await loadMyCourses(otherInstructor.id, "?interval=week");
  expect(other.trend.buckets.map(({ value }) => value)).toEqual([
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  ]);
  await expect(
    loadMyCourses(base.instructor.id, `?courseId=${foreignCourse.id}`),
  ).rejects.toMatchObject({ init: { status: 404 } });
  await expect(
    loadMyCourses(base.instructor.id, "?courseId=99999"),
  ).rejects.toMatchObject({ init: { status: 404 } });
});

it("buckets recorded sales by purchase date and counts team redemptions as enrollments", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-11T23:59:59.999Z"));

  const [otherInstructor, secondStudent] = testDb
    .insert(users)
    .values([
      { name: "Other Instructor", email: "other@example.com", role: UserRole.Instructor },
      { name: "Second Student", email: "second@example.com", role: UserRole.Student },
    ])
    .returning()
    .all();
  const [archivedCourse, foreignCourse] = testDb
    .insert(courses)
    .values([
      {
        title: "Archived Course",
        slug: "archived-course",
        description: "An archived course",
        salesCopy: "Archived course sales copy",
        instructorId: base.instructor.id,
        categoryId: base.category.id,
        status: CourseStatus.Archived,
        price: 10_000,
      },
      {
        title: "Other Course",
        slug: "other-course",
        description: "Another instructor's course",
        salesCopy: "Other course sales copy",
        instructorId: otherInstructor.id,
        categoryId: base.category.id,
        status: CourseStatus.Published,
      },
    ])
    .returning()
    .all();

  testDb.insert(purchases).values([
    { courseId: archivedCourse.id, userId: base.user.id, amountPaid: 2_500, country: "IN" },
    { courseId: archivedCourse.id, userId: secondStudent.id, amountPaid: 2_500, country: "IN" },
    { courseId: foreignCourse.id, userId: base.user.id, amountPaid: 9_999 },
  ]).run();
  const { coupons } = createTeamPurchase(base.user.id, base.course.id, 12_345, "US", 3);

  vi.setSystemTime(new Date("2026-01-12T00:00:00.000Z"));
  expect(redeemCoupon(coupons[0].code, base.user.id, "US").ok).toBe(true);
  expect(redeemCoupon(coupons[1].code, secondStudent.id, "US").ok).toBe(true);

  const sales = await loadMyCourses(base.instructor.id, "?measure=sales&interval=week");
  expect(sales).toMatchObject({
    overview: { salesCents: 17_345 },
    trend: { measure: "sales", interval: "week", courseId: null },
  });
  expect(sales.trend.buckets).toHaveLength(12);
  expect(sales.trend.buckets.slice(-3)).toEqual([
    { startDate: "2025-12-29", value: 0 },
    { startDate: "2026-01-05", value: 17_345 },
    { startDate: "2026-01-12", value: 0 },
  ]);

  const archived = await loadMyCourses(
    base.instructor.id,
    `?measure=sales&courseId=${archivedCourse.id}`,
  );
  expect(archived.trend).toMatchObject({ courseId: archivedCourse.id, interval: "month" });
  expect(archived.trend.buckets.slice(-2)).toEqual([
    { startDate: "2025-12-01", value: 0 },
    { startDate: "2026-01-01", value: 5_000 },
  ]);

  const activities = await loadMyCourses(
    base.instructor.id,
    `?measure=enrollments&interval=week&courseId=${base.course.id}`,
  );
  expect(activities.trend).toMatchObject({
    interval: "week",
    measure: "enrollments",
    courseId: base.course.id,
  });
  expect(activities.trend.buckets.slice(-2)).toEqual([
    { startDate: "2026-01-05", value: 0 },
    { startDate: "2026-01-12", value: 2 },
  ]);
  await expect(
    loadMyCourses(base.instructor.id, `?measure=sales&courseId=${foreignCourse.id}`),
  ).rejects.toMatchObject({ init: { status: 404 } });
});

it("requires a signed-in user", async () => {
  await expect(loadMyCourses()).rejects.toMatchObject({
    init: { status: 401 },
  });
});

it("denies access to students", async () => {
  await expect(loadMyCourses(base.user.id)).rejects.toMatchObject({
    init: { status: 403 },
  });
});

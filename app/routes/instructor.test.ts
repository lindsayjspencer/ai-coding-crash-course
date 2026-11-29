import { RouterContextProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  CourseStatus,
  courses,
  enrollments,
  purchases,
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

async function loadMyCourses(userId?: number) {
  const url = new URL("http://localhost/instructor");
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
  testDb.$client.close();
});

it("counts distinct students and weights completion by enrollment across owned courses", async () => {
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
        completedAt: "2026-01-02T00:00:00.000Z",
      },
      { courseId: base.course.id, userId: base.user.id },
      { courseId: archivedCourse.id, userId: base.user.id },
      { courseId: archivedCourse.id, userId: archivedStudent.id },
      {
        courseId: otherCourse.id,
        userId: otherStudent.id,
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
      }),
    ]),
  });
  expect(dashboard.courses).toHaveLength(2);

  const otherDashboard = await loadMyCourses(otherInstructor.id);
  expect(otherDashboard).toMatchObject({
    overview: { enrollmentCount: 1, completionRate: 100 },
    courses: [{ id: otherCourse.id, enrollmentCount: 1, completionRate: 100 }],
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

it("returns zero students and sales for a course with no enrollments or purchases", async () => {
  await expect(loadMyCourses(base.instructor.id)).resolves.toMatchObject({
    overview: { enrollmentCount: 0, salesCents: 0, completionRate: null },
    courses: [
      { id: base.course.id, enrollmentCount: 0, salesCents: 0, completionRate: null },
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

  await expect(loadMyCourses(instructor.id)).resolves.toEqual({
    overview: { enrollmentCount: 0, salesCents: 0, completionRate: null },
    courses: [],
  });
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

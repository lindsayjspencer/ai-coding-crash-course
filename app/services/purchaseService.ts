import { eq, and, sql } from "drizzle-orm";
import { db } from "~/db";
import { courses, purchases } from "~/db/schema";
import { getOrCreateTeamForUser } from "./teamService";
import { generateCoupons } from "./couponService";

// ─── Purchase Service ───
// Handles purchase records (transaction log separate from enrollments).
// Uses positional parameters (project convention).

export function createPurchase(
  userId: number,
  courseId: number,
  amountPaid: number,
  country: string | null
) {
  return db
    .insert(purchases)
    .values({ userId, courseId, amountPaid, country })
    .returning()
    .get();
}

export function findPurchase(userId: number, courseId: number) {
  return db
    .select()
    .from(purchases)
    .where(and(eq(purchases.userId, userId), eq(purchases.courseId, courseId)))
    .get();
}

export function getPurchasesByUser(userId: number) {
  return db.select().from(purchases).where(eq(purchases.userId, userId)).all();
}

export function getPurchasesByCourse(courseId: number) {
  return db
    .select()
    .from(purchases)
    .where(eq(purchases.courseId, courseId))
    .all();
}

export function getInstructorCourseSales(instructorId: number) {
  const courseSales = db
    .select({
      courseId: purchases.courseId,
      salesCents: sql<number>`sum(${purchases.amountPaid})`,
    })
    .from(purchases)
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(eq(courses.instructorId, instructorId))
    .groupBy(purchases.courseId)
    .all();

  return {
    salesCents: courseSales.reduce((total, course) => total + course.salesCents, 0),
    salesByCourse: new Map(
      courseSales.map(({ courseId, salesCents }) => [courseId, salesCents])
    ),
  };
}

// ─── Team Purchase ───

export function createTeamPurchase(
  userId: number,
  courseId: number,
  amountPaid: number,
  country: string | null,
  quantity: number
) {
  const purchase = createPurchase(userId, courseId, amountPaid, country);
  const team = getOrCreateTeamForUser(userId);
  const coupons = generateCoupons(team.id, courseId, purchase.id, quantity);
  return { purchase, team, coupons };
}

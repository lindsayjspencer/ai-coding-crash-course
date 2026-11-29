import { ArrowLeft, Users } from "lucide-react";
import { Form, Link, data } from "react-router";
import type { Route } from "./+types/instructor.$courseId.analytics";
import { AnalyticsRate } from "~/components/instructor/analytics-rate";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { UserRole } from "~/db/schema";
import { getCurrentUserId } from "~/lib/session";
import { getCourseById } from "~/services/courseService";
import {
  getCourseLessonAnalytics,
  getCourseQuizAnalytics,
  type EnrollmentCohort,
} from "~/services/courseAnalyticsService";
import { getUserById } from "~/services/userService";

export async function loader({ params, request }: Route.LoaderArgs) {
  const userId = await getCurrentUserId(request);
  if (userId === null) {
    throw data("Select a user from the DevUI panel to view course analytics.", {
      status: 401,
    });
  }

  if (getUserById(userId)?.role !== UserRole.Instructor) {
    throw data("Only instructors can access this page.", { status: 403 });
  }

  const courseId = Number(params.courseId);
  if (
    !/^\d+$/.test(params.courseId) ||
    !Number.isSafeInteger(courseId) ||
    courseId < 1
  ) {
    throw data("Invalid course ID.", { status: 400 });
  }

  const course = getCourseById(courseId);
  if (!course) {
    throw data("Course not found.", { status: 404 });
  }

  if (course.instructorId !== userId) {
    throw data("You can only view analytics for your own courses.", {
      status: 403,
    });
  }

  const cohort: EnrollmentCohort =
    new URL(request.url).searchParams.get("cohort") === "last-90-days"
      ? "last-90-days"
      : "all";
  const now = new Date();

  return {
    course: { id: course.id, title: course.title },
    cohort,
    ...getCourseLessonAnalytics(course.id, cohort, now),
    quizzes: getCourseQuizAnalytics([course.id], cohort, now),
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  const title = loaderData?.course.title;
  return [
    {
      title: title
        ? `${title} Analytics — Cadence`
        : "Course Analytics — Cadence",
    },
  ];
}

function LessonCountBar({
  count,
  total,
  color,
}: {
  count: number;
  total: number;
  color: string;
}) {
  return (
    <div className="flex min-w-24 items-center gap-2">
      <span className="w-8 shrink-0 tabular-nums">{count}</span>
      <div aria-hidden="true" className="h-2 w-full rounded-full bg-muted">
        <div
          className={`h-full rounded-full ${color}`}
          style={{ width: `${(count / Math.max(total, 1)) * 100}%` }}
        />
      </div>
    </div>
  );
}

export default function CourseAnalytics({ loaderData }: Route.ComponentProps) {
  const { cohort, course, learnerCount, lessons, quizzes } = loaderData;

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <Link
        to="/instructor"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        My Courses
      </Link>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Course Analytics</h1>
          <p className="mt-1 text-muted-foreground">{course.title}</p>
        </div>
        <Button asChild variant="outline">
          <Link to={`/instructor/${course.id}/students`}>
            <Users className="size-4" />
            Student Roster
          </Link>
        </Button>
      </div>

      <Form
        key={cohort}
        method="get"
        className="flex flex-wrap items-end gap-2"
      >
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Enrollment cohort
          <select
            name="cohort"
            defaultValue={cohort}
            className="h-9 rounded-md border border-input bg-background px-3 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <option value="all">All enrollments</option>
            <option value="last-90-days">Enrolled in the last 90 days</option>
          </select>
        </label>
        <Button type="submit" variant="outline">
          Apply
        </Button>
      </Form>

      <p className="text-sm text-muted-foreground">
        {learnerCount === 0
          ? "No enrollments in this cohort."
          : `${learnerCount} enrolled ${learnerCount === 1 ? "learner" : "learners"}`}
      </p>

      <Card>
        <CardContent>
          <h2 className="mb-4 text-lg font-semibold">Lesson completion</h2>
          {lessons.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              This course has no lessons yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Lesson
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Opened
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Completed
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Completion among opens
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {lessons.map((lesson) => (
                    <tr key={lesson.id}>
                      <th scope="row" className="px-3 py-3 font-medium">
                        <span className="block text-xs font-normal text-muted-foreground">
                          {lesson.moduleTitle}
                        </span>
                        {lesson.title}
                      </th>
                      <td className="px-3 py-3">
                        <LessonCountBar
                          count={lesson.openedCount}
                          total={learnerCount}
                          color="bg-sky-600"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <LessonCountBar
                          count={lesson.completedCount}
                          total={learnerCount}
                          color="bg-primary"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <AnalyticsRate
                          numerator={lesson.completedCount}
                          denominator={lesson.openedCount}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <h2 className="mb-4 text-lg font-semibold">Quiz performance</h2>
          {quizzes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              This course has no quizzes yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Quiz
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Learners who attempted
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      First-attempt pass rate
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Eventual pass rate
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {quizzes.map((quiz) => (
                    <tr key={quiz.id}>
                      <th scope="row" className="px-3 py-3 font-medium">
                        <span className="block text-xs font-normal text-muted-foreground">
                          {quiz.lessonTitle}
                        </span>
                        {quiz.title}
                      </th>
                      <td className="px-3 py-3 tabular-nums">
                        {quiz.attemptedCount}
                      </td>
                      <td className="px-3 py-3">
                        <AnalyticsRate
                          numerator={quiz.firstPassCount}
                          denominator={quiz.attemptedCount}
                        />
                      </td>
                      <td className="px-3 py-3">
                        <AnalyticsRate
                          numerator={quiz.eventualPassCount}
                          denominator={quiz.attemptedCount}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { CourseStatus } from "~/db/schema";
import { AnalyticsRate } from "./analytics-rate";

type ComparisonCourse = {
  id: number;
  title: string;
  status: CourseStatus;
  enrollmentCount: number;
  completionWithin30Days: { completedCount: number; eligibleCount: number };
  firstAttemptQuizPass: { firstPassCount: number; attemptedCount: number };
};

const metrics = [
  {
    key: "enrollments",
    label: "Enrollments",
    defaultDirection: "descending",
    value: (course: ComparisonCourse) => course.enrollmentCount,
  },
  {
    key: "completion",
    label: "30-day completion",
    defaultDirection: "ascending",
    value: ({ completionWithin30Days }: ComparisonCourse) =>
      completionWithin30Days.eligibleCount === 0
        ? null
        : completionWithin30Days.completedCount /
          completionWithin30Days.eligibleCount,
  },
  {
    key: "first-attempt-pass",
    label: "First-attempt quiz pass rate",
    defaultDirection: "ascending",
    value: ({ firstAttemptQuizPass }: ComparisonCourse) =>
      firstAttemptQuizPass.attemptedCount === 0
        ? null
        : firstAttemptQuizPass.firstPassCount /
          firstAttemptQuizPass.attemptedCount,
  },
] as const;

type Sort = {
  key: (typeof metrics)[number]["key"];
  direction: "ascending" | "descending";
};

export function CourseComparison({ courses }: { courses: ComparisonCourse[] }) {
  const [sort, setSort] = useState<Sort>({
    key: "enrollments",
    direction: "descending",
  });
  const metric = metrics.find(({ key }) => key === sort.key) ?? metrics[0];
  const sortedCourses = [...courses].sort((first, second) => {
    const firstValue = metric.value(first);
    const secondValue = metric.value(second);
    if (firstValue === null && secondValue !== null) return 1;
    if (secondValue === null && firstValue !== null) return -1;
    const multiplier = sort.direction === "ascending" ? 1 : -1;
    return (
      ((firstValue ?? 0) - (secondValue ?? 0)) * multiplier ||
      first.title.localeCompare(second.title) ||
      first.id - second.id
    );
  });

  return (
    <Card className="mb-8">
      <CardHeader>
        <h2 className="font-semibold">Course comparison</h2>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="pb-3 pr-4 font-medium">
                  Course
                </th>
                {metrics.map(({ key, label, defaultDirection }) => {
                  const direction =
                    sort.key === key ? sort.direction : undefined;
                  const Icon =
                    direction === "ascending"
                      ? ArrowUp
                      : direction === "descending"
                        ? ArrowDown
                        : ChevronsUpDown;
                  return (
                    <th
                      key={key}
                      scope="col"
                      aria-sort={direction}
                      className="pb-3 pl-4"
                    >
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium hover:text-foreground"
                        onClick={() =>
                          setSort({
                            key,
                            direction:
                              direction === undefined
                                ? defaultDirection
                                : direction === "ascending"
                                  ? "descending"
                                  : "ascending",
                          })
                        }
                      >
                        {label}
                        <Icon className="size-3.5" aria-hidden="true" />
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {sortedCourses.map(
                ({
                  id,
                  title,
                  status,
                  enrollmentCount,
                  completionWithin30Days,
                  firstAttemptQuizPass,
                }) => (
                  <tr key={id} className="border-b last:border-b-0">
                    <th scope="row" className="py-3 pr-4 font-medium">
                      {title}
                      {status === CourseStatus.Archived && (
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          Archived
                        </span>
                      )}
                    </th>
                    <td className="py-3 pl-4 tabular-nums">
                      {enrollmentCount}
                    </td>
                    <td className="py-3 pl-4">
                      <AnalyticsRate
                        numerator={completionWithin30Days.completedCount}
                        denominator={completionWithin30Days.eligibleCount}
                      />
                    </td>
                    <td className="py-3 pl-4">
                      <AnalyticsRate
                        numerator={firstAttemptQuizPass.firstPassCount}
                        denominator={firstAttemptQuizPass.attemptedCount}
                      />
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

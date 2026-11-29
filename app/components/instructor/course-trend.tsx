import { useNavigation, useSearchParams } from "react-router";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { CourseStatus } from "~/db/schema";
import { formatDollars } from "~/lib/utils";
import type { getInstructorTrend } from "~/services/instructorTrendService";

type CourseTrendProps = {
  trend: ReturnType<typeof getInstructorTrend>;
  courses: { id: number; title: string; status: CourseStatus }[];
};

const monthlyLabel = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const weeklyLabel = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const fullDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "long",
  timeZone: "UTC",
});
const number = new Intl.NumberFormat("en-US");

const selectClassName =
  "h-9 max-w-full rounded-md border border-input bg-background px-2 text-sm font-normal text-foreground focus-visible:outline-2 focus-visible:outline-ring";

export function CourseTrend({ trend, courses }: CourseTrendProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigation = useNavigation();
  const isSales = trend.measure === "sales";
  const measureLabel = isSales ? "Course sales" : "Enrollments";
  const formatValue = isSales ? formatDollars : number.format;
  const formatLabel = trend.interval === "month" ? monthlyLabel : weeklyLabel;
  const maximum = Math.max(1, ...trend.buckets.map(({ value }) => value));

  function updateFilter(
    name: "courseId" | "interval" | "measure",
    value: string
  ) {
    const params = new URLSearchParams(
      navigation.location?.search ?? searchParams
    );
    if (value) {
      params.set(name, value);
    } else {
      params.delete(name);
    }
    setSearchParams(params, { preventScrollReset: true });
  }

  return (
    <Card className="mb-8">
      <CardHeader className="gap-4">
        <h2 className="font-semibold">Course activity</h2>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Trend measure"
        >
          <Button
            size="sm"
            type="button"
            variant={isSales ? "outline" : "default"}
            aria-pressed={!isSales}
            onClick={() => updateFilter("measure", "")}
          >
            Enrollments
          </Button>
          <Button
            size="sm"
            type="button"
            variant={isSales ? "default" : "outline"}
            aria-pressed={isSales}
            onClick={() => updateFilter("measure", "sales")}
          >
            Course sales
          </Button>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex max-w-full flex-col gap-1 text-sm font-medium text-muted-foreground">
            Course
            <select
              className={selectClassName}
              value={trend.courseId ?? ""}
              onChange={(event) => updateFilter("courseId", event.target.value)}
            >
              <option value="">All courses</option>
              {courses.map(({ id, title, status }) => (
                <option key={id} value={id}>
                  {title}
                  {status === CourseStatus.Archived ? " (Archived)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-muted-foreground">
            Interval
            <select
              className={selectClassName}
              value={trend.interval}
              onChange={(event) => updateFilter("interval", event.target.value)}
            >
              <option value="month">Last 12 months</option>
              <option value="week">Last 12 weeks</option>
            </select>
          </label>
        </div>
      </CardHeader>
      <CardContent>
        <div
          role="region"
          aria-label={`${measureLabel} by ${trend.interval}`}
          tabIndex={0}
          className="overflow-x-auto rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ol
            role="list"
            className="grid min-w-[46rem] grid-cols-12 pt-7 text-center"
          >
            {trend.buckets.map(({ startDate, value }) => {
              const start = new Date(startDate);
              const label = formatLabel.format(start);
              const period =
                trend.interval === "month"
                  ? label
                  : `Week of ${fullDate.format(start)}`;

              return (
                <li key={startDate} className="flex flex-col">
                  <time
                    dateTime={startDate}
                    aria-label={period}
                    className="order-last mt-2 whitespace-nowrap text-xs text-muted-foreground"
                  >
                    {label}
                  </time>
                  <div className="flex h-40 items-end justify-center border-b">
                    <div
                      className="relative w-full"
                      style={{ height: `${(value / maximum) * 100}%` }}
                    >
                      <div
                        aria-hidden="true"
                        className="mx-auto size-full max-w-10 rounded-t-md bg-chart-2"
                      />
                      <span className="absolute inset-x-0 bottom-full mb-1 text-xs font-medium tabular-nums">
                        {formatValue(value)}
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </CardContent>
    </Card>
  );
}

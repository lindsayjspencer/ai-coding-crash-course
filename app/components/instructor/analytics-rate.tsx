type AnalyticsRateProps = {
  numerator: number;
  denominator: number;
};

export function AnalyticsRate({ numerator, denominator }: AnalyticsRateProps) {
  const rounded =
    denominator > 0 ? Math.round((numerator / denominator) * 100) : null;
  const rate =
    rounded === null
      ? "—"
      : numerator > 0 && rounded === 0
        ? "<1%"
        : `${rounded}%`;

  return (
    <span className="inline-flex items-baseline gap-2 whitespace-nowrap tabular-nums">
      <span className="font-medium">{rate}</span>
      <span className="text-xs text-muted-foreground">
        {numerator} / {denominator}
      </span>
    </span>
  );
}

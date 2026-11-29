type AnalyticsRateProps = {
  numerator: number;
  denominator: number;
};

export function AnalyticsRate({ numerator, denominator }: AnalyticsRateProps) {
  const rate =
    denominator === 0 ? "—" : `${Math.round((numerator / denominator) * 100)}%`;

  return (
    <span className="inline-flex items-baseline gap-2 whitespace-nowrap tabular-nums">
      <span className="font-medium">{rate}</span>
      <span className="text-xs text-muted-foreground">
        {numerator} / {denominator}
      </span>
    </span>
  );
}

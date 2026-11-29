import { sql, type SQLWrapper } from "drizzle-orm";

export function sqliteUtcTimestamp(value: SQLWrapper, modifier?: string) {
  const offset = modifier === undefined ? sql.empty() : sql`, ${modifier}`;
  return sql<string>`strftime('%Y-%m-%dT%H:%M:%fZ', ${value}${offset})`;
}

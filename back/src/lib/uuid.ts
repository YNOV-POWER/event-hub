const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids are stored as PostgreSQL `uuid`: anything else cannot exist and would make the query fail. */
export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

import type { EventRegistrantDetails } from "./registration.model.js";

/**
 * Spreadsheet formula prefixes (OWASP CSV Injection): cells starting with `=`, `+`, `-`, `@`,
 * tab or carriage return (even after leading whitespace) are prefixed with `'` so spreadsheet
 * applications treat them strictly as literal text.
 */
const FORMULA_INJECTION_PATTERN = /^[=+\-@\t\r]|^\s+[=+\-@]/;
const NEEDS_QUOTES_PATTERN = /[",;\r\n]/;
const UTF8_BOM = "\uFEFF";

const CSV_HEADERS = ["displayName", "email", "status", "position", "createdAt"] as const;

export function escapeCsvCell(value: string): string {
  const neutralized = FORMULA_INJECTION_PATTERN.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES_PATTERN.test(neutralized)
    ? `"${neutralized.replaceAll('"', '""')}"`
    : neutralized;
}

export function formatEventRegistrantsCsv(registrants: readonly EventRegistrantDetails[]): string {
  const rows: (readonly string[])[] = [
    CSV_HEADERS,
    ...registrants.map((item) => [
      item.displayName,
      item.email,
      item.status,
      item.position === null ? "" : String(item.position),
      item.createdAt.toISOString(),
    ]),
  ];

  return `${UTF8_BOM}${rows.map((row) => row.map(escapeCsvCell).join(",")).join("\r\n")}\r\n`;
}

/** Safe ASCII slug for the `Content-Disposition` filename header (prevents header injection). */
export function toCsvFilenameSlug(title: string): string {
  const slug = title
    .normalize("NFD")
    .replaceAll(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug.length > 0 ? slug : "event";
}

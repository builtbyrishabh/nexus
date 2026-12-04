/**
 * One rule for every metadata provider: a field is usable only if it is a non-blank string.
 * Fields are validated one by one, so a blank author never discards a good title.
 */
export function metaText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

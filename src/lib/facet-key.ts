/** Case-, spacing-, punctuation-, and accent-insensitive key for exact facets (brand, category). */
export function normalizeFacetValue(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

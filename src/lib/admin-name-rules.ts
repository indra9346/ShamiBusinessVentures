export const ADMIN_NAME_MAX = 80;

export const tidyName = (typed: string) => typed.replace(/\s+/g, " ").trim();

/** Why this name can't be saved, or "" when it can. */
export function adminNameProblem(typed: string): string {
  const name = tidyName(typed);
  if (name.length < 2) return "Enter your name, at least 2 letters.";
  if (!/\p{L}/u.test(name)) return "A name needs letters.";
  if (name.length > ADMIN_NAME_MAX) return "Keep the name within 80 letters.";
  return "";
}

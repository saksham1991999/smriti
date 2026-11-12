/** One entry of an `src/i18n-pending/*.json` table: a string, or `one`/`other` plural forms. */
export type PendingEntry = string | { one: string; other: string };

/** A string waiting for the shared catalogue: `{name}` values filled, the plural form picked by `values.n`. */
export function pendingString(locale: "en" | "hi", entry: PendingEntry, values: Record<string, string | number> = {}): string {
  const s = typeof entry === "string" ? entry : entry[new Intl.PluralRules(locale).select(Number(values.n ?? 0)) === "one" ? "one" : "other"];
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

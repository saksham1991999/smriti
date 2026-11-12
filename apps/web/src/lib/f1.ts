/** Strings waiting for the catalogue (src/i18n-pending/f1.json): `{name}` filled, `one`/`other` picked by `n`. */
import pending from "../i18n-pending/f1.json";
import { useI18n } from "./i18n";

export type F1Key = keyof (typeof pending)["en"];

export function f1Text(locale: "en" | "hi", key: F1Key, values: Record<string, string | number> = {}): string {
  const v: string | { one: string; other: string } = pending[locale][key];
  const s = typeof v === "string" ? v : v[new Intl.PluralRules(locale).select(Number(values.n ?? 0)) === "one" ? "one" : "other"];
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

export function useF1Text() {
  const { locale } = useI18n();
  return (key: F1Key, values?: Record<string, string | number>) => f1Text(locale, key, values);
}

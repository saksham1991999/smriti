/** Strings waiting for the catalogue (src/i18n-pending/f2.json), with `{name}` values filled. */
import pending from "../i18n-pending/f2.json";
import { useI18n } from "./i18n";

export type F2Key = keyof (typeof pending)["en"];

export function f2Text(locale: "en" | "hi", key: F2Key, values: Record<string, string | number> = {}): string {
  return pending[locale][key].replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

export function useF2Text() {
  const { locale } = useI18n();
  return (key: F2Key, values?: Record<string, string | number>) => f2Text(locale, key, values);
}

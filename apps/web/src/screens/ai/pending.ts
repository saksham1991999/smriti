/** Strings waiting for the catalogue (src/i18n-pending/ai.json and w2.json), with `{name}` values filled. */
import pending from "../../i18n-pending/ai.json";
import w2 from "../../i18n-pending/w2.json";
import { useI18n } from "../../lib/i18n";
import { pendingString } from "../../lib/pending";

export type AiKey = keyof (typeof pending)["en"];
export type W2Key = keyof (typeof w2)["en"];

export function aiText(locale: "en" | "hi", key: AiKey, values: Record<string, string | number> = {}): string {
  return pendingString(locale, pending[locale][key], values);
}

export function useAiText() {
  const { locale } = useI18n();
  return (key: AiKey, values?: Record<string, string | number>) => aiText(locale, key, values);
}

export function useW2Text() {
  const { locale } = useI18n();
  return (key: W2Key, values: Record<string, string | number> = {}) => pendingString(locale, w2[locale][key], values);
}

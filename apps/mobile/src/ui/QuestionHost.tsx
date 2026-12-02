import type { Schemas } from '@smriti/api-client';
import type { TypedBundle } from '@smriti/content-schema/runtime';
import { PlayerProvider } from '@smriti/lesson-player-native';
import { useMemo, type ReactNode } from 'react';

import { useApp, useT, useUiState } from '../services/context';

type Locale = 'en' | 'hi';

/**
 * lesson-player-native's question renderers outside a lesson (mocks, drills, the daily challenge,
 * solutions). Server questions come without a lesson bundle, so the screen passes the response's
 * `media` (refs resolved by the API) and `math` (SVG the publisher pre-rendered, TRD §4) and this
 * builds the bundle maps the player reads. Ready media loads from the seed pack or the content
 * server, as in lessons; `unavailable` media shows the player's "media missing" box. Maths with
 * no pre-rendered SVG shows its TeX source (RichText's fallback).
 */
export function QuestionHost({
  children,
  online = true,
  media,
  math,
  locale,
}: {
  children: ReactNode;
  online?: boolean;
  media?: Record<string, Schemas['QuestionMedia']>;
  math?: Record<string, Schemas['QuestionMath']>;
  /** The language the questions show in (a mock's paper language); the app's language by default. */
  locale?: Locale;
}) {
  const app = useApp();
  const t = useT();
  const appLocale = useUiState((s) => s.locale);
  const lang = locale ?? appLocale;
  const ctx = useMemo(
    () => ({
      t,
      bundle: hostBundle(lang, media, math),
      resolveMedia: (url: string) => app.deps.content.asset(lang, url),
      online,
    }),
    [app, t, lang, media, math, online],
  );
  return <PlayerProvider value={ctx}>{children}</PlayerProvider>;
}

/** The maps of a bundle the question renderers read, from a server response. */
function hostBundle(locale: Locale, media: Record<string, Schemas['QuestionMedia']> = {}, math: Record<string, Schemas['QuestionMath']> = {}): TypedBundle {
  const resolved = Object.fromEntries(Object.entries(media).map(([ref, m]) => [ref, { ...m, alt: m.alt ? (m.alt[locale] ?? m.alt.en ?? null) : null }]));
  return { math, media: resolved, cards: [], questions: {}, mnemonics: {}, sheets: {} } as unknown as TypedBundle;
}

import type { DeckRow, NoteRow, PalaceRow, UserCardRow } from '@smriti/app-core';
import { formulaMatches, matchesQuery } from '@smriti/app-core';
import { unwrap } from '@smriti/api-client';
import { searchElements } from '@smriti/content-schema/elements';
import {
  Button,
  Card,
  ChoiceChips,
  EmptyState,
  Icon,
  IconButton,
  Spinner,
  Text,
  TextField,
} from '@smriti/ui-native';
import { useQuery } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { LABS } from '../src/content/labs';
import { useApp, useQueryScope, useT, useUiState } from '../src/services/context';
import { useOnline } from '../src/ui/hooks';
import { Screen } from '../src/ui/Screen';

type Scope = 'all' | 'topics' | 'formulas' | 'pyq' | 'labs' | 'mine';
type Group = 'topics' | 'formulas' | 'pyq' | 'labs' | 'memory' | 'notes';

interface SearchRow {
  id: string;
  group: Group;
  title: string;
  meta: string;
  icon: 'BookBookmark' | 'FileText' | 'Question' | 'Flask' | 'Cards' | 'NotePencil';
  onPress: () => void;
}

interface LocalSearchData {
  decks: DeckRow[];
  cards: UserCardRow[];
  notes: NoteRow[];
  palaces: PalaceRow[];
}

const GROUP_ORDER: Group[] = ['topics', 'formulas', 'pyq', 'labs', 'memory', 'notes'];

function localized(value: unknown, locale: 'en' | 'hi'): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record[locale] === 'string') return record[locale] as string;
    if (typeof record.en === 'string') return record.en as string;
  }
  return '';
}

function jsonText(value: unknown, locale: 'en' | 'hi'): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((item) => jsonText(item, locale)).filter(Boolean).join(' ');
  if (value && typeof value === 'object') {
    const text = (value as Record<string, unknown>).text;
    return localized(value, locale) || (typeof text === 'string' ? text : '');
  }
  return '';
}

function scopeHas(scope: Scope, group: Group): boolean {
  return scope === 'all' || scope === group || (scope === 'mine' && (group === 'memory' || group === 'notes'));
}

/** HOME-05: global search with local content, device memory and online PYQ results. */
export default function SearchScreen() {
  const app = useApp();
  const t = useT();
  const locale = useUiState((s) => s.locale);
  const online = useOnline();
  const scope = useQueryScope();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [filter, setFilter] = useState<Scope>('all');
  const [recent, setRecent] = useState<string[]>([]);
  const trackedQuery = useRef('');
  const activeQuery = query.trim();
  const deferredQuery = useDeferredValue(activeQuery);
  const remoteQuery = debounced.trim();
  const recentMax = app.flags.get('search.recent_max') ?? 0; // owner flag: no recents until it is set

  useEffect(() => {
    app.track('search_opened', { query_length: '0', result_count: 0 });
  }, [app]);

  useEffect(() => {
    void app.deps.stores.kv
      .get('search.recent')
      .then((raw) => setRecent(raw ? (JSON.parse(raw) as unknown[]).filter((item): item is string => typeof item === 'string').slice(0, recentMax) : []))
      .catch(() => undefined);
  }, [app, recentMax]);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query), 250);
    return () => clearTimeout(id);
  }, [query]);

  const server = useQuery({
    queryKey: ['search', scope, remoteQuery, locale],
    enabled: online && remoteQuery.length >= 2,
    retry: false,
    staleTime: 60_000,
    queryFn: () =>
      unwrap(
        app.api.GET('/v1/search', {
          params: { query: { q: remoteQuery, locale, exam: app.examProfileId() } },
        }),
      ),
  });

  const local = useQuery<LocalSearchData>({
    queryKey: ['search', 'local', scope, locale],
    queryFn: async () => ({
      decks: await app.deps.stores.storage.decks.all(),
      cards: await app.deps.stores.storage.cards.all(),
      notes: await app.deps.stores.storage.notes.all(),
      palaces: await app.deps.stores.storage.palaces.all(),
    }),
    staleTime: 30_000,
  });

  const tryTopics = useMemo(() => {
    const first = app.deps.content.subjects(locale, app.examProfileId())[0];
    return first?.chapters.flatMap((chapter) => chapter.topics).slice(0, 5) ?? [];
  }, [app, locale]);

  const rows = useMemo<SearchRow[]>(() => {
    const q = deferredQuery;
    if (!q) return [];
    const result: SearchRow[] = [];
    const subjects = app.deps.content.subjects(locale, app.examProfileId());
    if (scopeHas(filter, 'topics')) {
      for (const subject of subjects) {
        for (const chapter of subject.chapters) {
          for (const topic of chapter.topics) {
            if (!matchesQuery(topic.name, q) && !matchesQuery(chapter.name, q)) continue;
            result.push({
              id: `topic:${topic.id}`,
              group: 'topics',
              title: topic.name,
              meta: `${subject.name} · ${chapter.name}`,
              icon: 'BookBookmark',
              onPress: () => router.push({ pathname: '/lesson/[topicId]', params: { topicId: topic.id } }),
            });
          }
        }
      }
    }
    if (scopeHas(filter, 'formulas')) {
      for (const subject of subjects) {
        for (const chapter of subject.chapters) {
          for (const topic of chapter.topics) {
            const bundle = app.deps.content.load(locale, topic.id, 'deep_dive', app.examProfileId());
            for (const card of bundle?.bundle.cards ?? []) {
              if (card.type !== 'formula') continue;
              const rawTitle = localized((card as { title?: unknown }).title, locale);
              const latex = localized((card as { latex?: unknown }).latex, locale);
              const spoken = localized((card as { spoken?: unknown }).spoken, locale);
              if (!formulaMatches({ title: rawTitle, latex, spoken, chapter_name: chapter.name }, q)) continue;
              const title = rawTitle || latex;
              result.push({ id: `formula:${topic.id}:${card.id}`, group: 'formulas', title, meta: `${subject.name} · ${chapter.name}`, icon: 'FileText', onPress: () => router.push({ pathname: '/lesson/[topicId]', params: { topicId: topic.id } }) });
            }
          }
        }
      }
    }
    if (scopeHas(filter, 'pyq')) {
      for (const hit of server.data?.hits ?? []) {
        if (hit.ref_kind !== 'pyq') continue;
        result.push({ id: `pyq:${hit.ref_id}`, group: 'pyq', title: hit.title, meta: [hit.session_label, hit.body].filter(Boolean).join(' · '), icon: 'Question', onPress: () => router.push('/pyq' as Href) });
      }
    }
    if (scopeHas(filter, 'labs')) {
      for (const lab of LABS) {
        const title = lab.title[locale] ?? lab.title.en;
        if (!matchesQuery(title, q) && !matchesQuery(lab.subject, q)) continue;
        result.push({ id: `lab:${lab.id}`, group: 'labs', title, meta: t('learn:HOME-05.group_headings.4'), icon: 'Flask', onPress: () => router.push({ pathname: '/lab/[id]', params: { id: lab.id } }) });
      }
      for (const element of searchElements) {
        if (!matchesQuery(element.name_en, q) && !matchesQuery(element.symbol, q) && !String(element.z).includes(q.trim())) continue;
        result.push({ id: `element:${element.z}`, group: 'labs', title: `${element.name_en} (${element.symbol})`, meta: t('learn:HOME-05.element_meta', { number: element.z }), icon: 'FileText', onPress: () => router.push('/labs' as Href) });
      }
    }
    if (filter === 'all' || filter === 'mine') {
      for (const deck of local.data?.decks ?? []) {
        if (deck.deleted_at || !matchesQuery(deck.title, q)) continue;
        result.push({ id: `deck:${deck.id}`, group: 'memory', title: deck.title, meta: t('learn:HOME-05.deck_meta', { n: local.data?.cards.filter((card) => card.deck_id === deck.id && !card.deleted_at).length ?? 0 }), icon: 'Cards', onPress: () => router.push({ pathname: '/review', params: { deck: deck.id } }) });
      }
      for (const note of local.data?.notes ?? []) {
        if (note.deleted_at || !matchesQuery(note.title, q)) continue;
        result.push({ id: `note:${note.id}`, group: 'notes', title: note.title, meta: t('learn:HOME-05.group_headings.6'), icon: 'NotePencil', onPress: () => router.push('/memory' as Href) });
      }
      for (const palace of local.data?.palaces ?? []) {
        if (palace.deleted_at || !matchesQuery(palace.name, q)) continue;
        result.push({ id: `palace:${palace.id}`, group: 'memory', title: palace.name, meta: t('learn:HOME-05.group_headings.5'), icon: 'Cards', onPress: () => router.push(`/palace/${palace.id}` as Href) });
      }
      for (const card of local.data?.cards ?? []) {
        const title = jsonText(card.front, locale);
        if (card.deleted_at || !matchesQuery(title, q)) continue;
        result.push({ id: `card:${card.id}`, group: 'notes', title, meta: t('learn:HOME-05.group_headings.6'), icon: 'NotePencil', onPress: () => router.push('/memory' as Href) });
      }
    }
    return result;
  }, [app, deferredQuery, filter, local.data, locale, server.data, t]);

  useEffect(() => {
    if (!remoteQuery) {
      trackedQuery.current = '';
      return;
    }
    if (server.isFetching || local.isFetching) return;
    const trackingKey = `${remoteQuery}|${online}`;
    if (trackedQuery.current === trackingKey) return;
    trackedQuery.current = trackingKey;
    app.track('search_performed', { query_length: String(Math.min(remoteQuery.length, 20)), result_count: rows.length, groups_with_results: String(new Set(rows.map((row) => row.group)).size), is_offline: !online });
  }, [app, online, remoteQuery, rows, server.isFetching, local.isFetching]);

  const remember = (value: string) => {
    const next = [value, ...recent.filter((item) => item !== value)].slice(0, recentMax);
    setRecent(next);
    void app.deps.stores.kv.set('search.recent', JSON.stringify(next));
  };
  const clearRecent = () => {
    setRecent([]);
    app.track('search_recent_cleared', {});
    void app.deps.stores.kv.set('search.recent', JSON.stringify([]));
  };
  const removeRecent = (value: string) => {
    const next = recent.filter((item) => item !== value);
    setRecent(next);
    void app.deps.stores.kv.set('search.recent', JSON.stringify(next));
  };
  const openRecent = (value: string) => {
    app.track('search_recent_tapped', {});
    setQuery(value);
  };
  const open = (row: SearchRow, position: number) => {
    app.track('search_result_tapped', { group: row.group, position });
    if (activeQuery) remember(activeQuery);
    row.onPress();
  };
  const petName = app.store.getState().pet?.name ?? '';
  const grouped = GROUP_ORDER.map((group) => ({ group, rows: rows.filter((row) => row.group === group) })).filter((entry) => entry.rows.length > 0);

  return (
    <Screen testID="HOME-05">
      <View style={styles.header}>
        <IconButton icon="CaretLeft" label={t('ui:common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/learn' as Href))} />
        <Text variant="title" heading style={styles.grow}>{t('learn:WEB-10.search')}</Text>
      </View>
      <TextField label={t('learn:WEB-10.search')} value={query} onChange={setQuery} placeholder={t('learn:HOME-05.placeholder')} testID="search-input" />
      <ChoiceChips
        label={t('learn:WEB-10.search')}
        hideLabel
        options={[
          { value: 'all', label: t('learn:HOME-05.scopes.1') },
          { value: 'topics', label: t('learn:HOME-05.scopes.2') },
          { value: 'formulas', label: t('learn:HOME-05.scopes.3') },
          { value: 'pyq', label: t('learn:HOME-05.scopes.4') },
          { value: 'labs', label: t('learn:HOME-05.scopes.5') },
          { value: 'mine', label: t('learn:HOME-05.scopes.6') },
        ]}
        value={[filter]}
        onChange={(values) => setFilter((values[0] as Scope | undefined) ?? 'all')}
        testID="search-scopes"
      />
      {!online ? <Text variant="caption" tone="muted">{t('learn:HOME-05.offline')}</Text> : null}
      {server.isError ? <Text variant="caption" tone="error">{t('learn:HOME-05.error')}</Text> : null}
      {!activeQuery ? (
        <View style={styles.stack} testID="search-recent">
          {recent.length ? <View style={styles.recentHeader}><Text variant="label">{t('learn:HOME-05.recent')}</Text><Button size="sm" variant="ghost" label={t('learn:HOME-05.clear')} onPress={clearRecent} /></View> : null}
          {recent.map((item) => <View key={item} style={styles.recentRow}><Button size="sm" variant="ghost" label={item} onPress={() => openRecent(item)} /><IconButton icon="X" label={`${t('learn:HOME-05.clear')} ${item}`} onPress={() => removeRecent(item)} /></View>)}
          <Text variant="label">{t('learn:HOME-05.try')}</Text>
          <View style={styles.chips}>{tryTopics.map((topic) => <Button key={topic.id} size="sm" variant="ghost" label={topic.name} onPress={() => setQuery(topic.name)} />)}</View>
          {!recent.length && !tryTopics.length ? <EmptyState illustration="ui-search-empty" text={t('learn:HOME-05.placeholder')} testID="search-empty" /> : null}
        </View>
      ) : server.isPending && online && remoteQuery.length >= 2 && remoteQuery === activeQuery && !rows.length ? (
        <Spinner label={t('learn:WEB-10.search')} />
      ) : !rows.length ? (
        <EmptyState illustration="ui-search-empty" text={t('learn:HOME-05.no_results', { pet_name: petName })} action={{ label: t('learn:HOME-05.no_results_cta', { pet_name: petName }), onPress: () => router.push({ pathname: '/tutor', params: { query: activeQuery } }) }} testID="search-no-results" />
      ) : (
        <View style={styles.stack} testID="search-results">
          {grouped.map(({ group, rows: groupRows }) => (
            <View key={group} style={styles.stack} testID={`search-group-${group}`}>
              <Text variant="heading">{t(`learn:HOME-05.group_headings.${GROUP_ORDER.indexOf(group) + 1}` as never)}</Text>
              {groupRows.slice(0, filter === 'all' ? 3 : 50).map((row, index) => (
                <Card key={row.id} outlined onPress={() => open(row, index)} testID={`search-result-${row.id}`} accessibilityLabel={`${row.title}, ${row.meta}`}>
                  <View style={styles.row}><Icon name={row.icon} color="primary" /><View style={styles.grow}><Text variant="body">{row.title}</Text><Text variant="caption" tone="muted">{row.meta}</Text></View><Icon name="CaretRight" color="inkMuted" size={20} /></View>
                </Card>
              ))}
              {filter === 'all' && groupRows.length > 3 ? <Text variant="caption" tone="muted">{t('learn:HOME-05.see_all', { n: groupRows.length })}</Text> : null}
            </View>
          ))}
        </View>
      )}
      <Button variant="ghost" label={t('learn:HOME-05.cancel')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/learn' as Href))} testID="search-cancel" />
    </Screen>
  );
}

const styles = StyleSheet.create({ header: { flexDirection: 'row', alignItems: 'center', gap: 8 }, grow: { flex: 1 }, list: { gap: 8 }, stack: { gap: 8 }, chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, recentHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, recentRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 } });

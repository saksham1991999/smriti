import { knownPercent, type DeckRow, type SrsCardRow, type SrsScheduler } from '@smriti/app-core';
import { useQuery } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { Banner, Button, Card, Chip, EmptyState, Icon, Spinner, Text } from '@smriti/ui-native';
import { useApp, useT, useUiState } from '../src/services/context';
import { cardTopic, Reviews } from '../src/services/reviews';
import { BackHeader, Screen } from '../src/ui/Screen';
import { useOnline } from '../src/ui/hooks';

type DeckView = { id: string; title: string; cards: number; due: number; known: number; topic?: string };

function summarise(rows: SrsCardRow[], scheduler: SrsScheduler): Pick<DeckView, 'cards' | 'due' | 'known'> {
  const now = Date.now();
  const live = rows.filter((row) => !row.suspended);
  return { cards: live.length, due: live.filter((row) => Date.parse(row.due_at) <= now).length, known: knownPercent(rows, now, scheduler) };
}

/** MEM-07. Device decks are useful offline and open the existing review route. */
export default function Decks() {
  const app = useApp();
  const t = useT();
  const locale = useUiState((s) => s.locale);
  const online = useOnline();
  const reviews = useMemo(() => new Reviews(app), [app]);
  const query = useQuery({
    queryKey: ['smriti', 'memory', 'decks'],
    queryFn: async () => ({ decks: await app.deps.stores.storage.decks.all(), cards: await app.deps.stores.storage.srs_cards.all() }),
  });
  const views = useMemo(() => {
    if (!query.data) return [];
    const byTopic = new Map<string, SrsCardRow[]>();
    const byDeck = new Map<string, SrsCardRow[]>();
    for (const row of query.data.cards) {
      if (row.deck_id) byDeck.set(row.deck_id, [...(byDeck.get(row.deck_id) ?? []), row]);
      else {
        const topic = cardTopic(row);
        if (topic) byTopic.set(topic, [...(byTopic.get(topic) ?? []), row]);
      }
    }
    const system = [...byTopic].map(([topic, rows]) => ({
      id: `topic:${topic}`,
      title: app.deps.content.topic(locale, topic, app.examProfileId())?.name ?? topic,
      topic,
      ...summarise(rows, reviews.scheduler),
    }));
    const own = query.data.decks
      .filter((deck: DeckRow) => !deck.deleted_at)
      .map((deck: DeckRow) => ({
        id: deck.id,
        title: deck.title,
        topic: undefined,
        ...summarise(byDeck.get(deck.id) ?? [], reviews.scheduler),
      }));
    return [...own, ...system].sort((a, b) => b.due - a.due || a.title.localeCompare(b.title));
  }, [app, locale, query.data, reviews]);
  const due = views.reduce((total, deck) => total + deck.due, 0);

  return (
    <Screen testID="MEM-07">
      <BackHeader
        title={t('memory_labs:MEM-07.title')}
        backLabel={t('ui:common.back')}
        onBack={() => router.back()}
      />
      {!online ? <Banner tone="offline" icon="WifiSlash" text={t('learn:HOME-01.offline_banner')} testID="decks-offline" /> : null}
      {query.isPending ? <Spinner label={t('memory_labs:MEM-07.title')} /> : null}
      {query.isError ? <Text tone="error">{t('learn:LES-11.error')}</Text> : null}
      {due > 0 ? (
        <Card tone="tint" testID="decks-due">
          <View style={styles.row}>
            <Icon name="Cards" color="primary" />
            <Text variant="label" style={styles.grow}>
              {t('memory_labs:MEM-07.due_strip', { n: due })}
            </Text>
            <Button
              size="sm"
              label={t('memory_labs:MEM-07.study_all')}
              onPress={() => router.push('/review' as Href)}
              testID="decks-study-all"
            />
          </View>
        </Card>
      ) : null}
      {query.data && views.length === 0 ? (
        <EmptyState illustration="ui-all-caught-up" text={t('memory_labs:MEM-07.empty_mine')} />
      ) : (
        <View style={styles.gap} testID="decks-list">
          {views.map((deck) => (
            <Card key={deck.id} outlined testID={`deck-${deck.id}`}>
              <View style={styles.row}>
                <Icon
                  name={deck.id.startsWith('topic:') ? 'BookBookmark' : 'Cards'}
                  color="primary"
                />
                <View style={styles.grow}>
                  <Text variant="label">{deck.title}</Text>
                  <Text variant="caption" tone="muted">
                    {t('memory_labs:MEM-07.meta', { c: deck.cards, d: deck.due, p: deck.known })}
                  </Text>
                </View>
                {deck.due > 0 ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    label={t('memory_labs:MEM-07.study_all')}
                    onPress={() =>
                      router.push(
                        deck.topic
                          ? { pathname: '/review', params: { topic: deck.topic } }
                          : { pathname: '/review', params: { deck: deck.id } },
                      )
                    }
                    testID={`deck-study-${deck.id}`}
                  />
                ) : (
                  <Chip kind="status" tone="sunken" label={t('memory_labs:MEM-07.started_chip')} />
                )}
              </View>
            </Card>
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1 },
});

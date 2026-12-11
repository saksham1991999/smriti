/**
 * HOME-05 search rows, shared by mobile and web. Each app loads its own data and passes it in.
 * What matches, which scope shows which group, the order and the cap are the same on both.
 * An app adds the text, icon and navigation for each row kind.
 */
import { formulaMatches, matchesQuery } from './search';

export type SearchScope = 'all' | 'topics' | 'formulas' | 'pyq' | 'labs' | 'mine';
export type SearchGroup = 'topics' | 'formulas' | 'pyq' | 'labs' | 'memory' | 'notes';
export type SearchRowKind = 'topic' | 'serverTopic' | 'formula' | 'pyq' | 'lab' | 'element' | 'deck' | 'palace' | 'note' | 'card';

export const SEARCH_GROUP_ORDER: readonly SearchGroup[] = ['topics', 'formulas', 'pyq', 'labs', 'memory', 'notes'];

export interface SearchSubject {
  name: string;
  chapters: { name: string; topics: { id: string; name: string }[] }[];
}

export interface SearchFormula {
  topicId: string;
  id: string;
  /** Matched with the LaTeX, spoken text and chapter name. */
  title: string;
  /** The row text. The app sets it, for example to the LaTeX when a card has no title. */
  label: string;
  latex: string;
  spoken?: string | null;
  chapterName: string;
  /** The second line. The app sets it, because the screens show different text. */
  meta: string;
}

export interface SearchServerHit {
  ref_kind: string;
  ref_id: string;
  title: string;
  session_label?: string | null;
  body?: string | null;
}

export interface SearchLab {
  id: string;
  title: string;
  /** Matched too when set. Mobile sets it; web matches the title only. */
  subject?: string;
}

export interface SearchElement {
  z: number;
  name_en: string;
  symbol: string;
}

export interface SearchRecord {
  id: string;
  title: string;
  deleted_at?: string | null;
}

export interface SearchPalace {
  id: string;
  name: string;
  deleted_at?: string | null;
}

export interface SearchSource {
  subjects: SearchSubject[];
  formulas: SearchFormula[];
  /** Server hits. A topic hit is added only when no topic row has the same id. */
  serverHits: SearchServerHit[];
  labs: SearchLab[];
  elements: readonly SearchElement[];
  decks: SearchRecord[];
  palaces: SearchPalace[];
  notes: SearchRecord[];
  cards: SearchRecord[];
}

export interface SearchRow {
  /** Row id, for example `topic:<id>`. Screens use it in test ids. */
  id: string;
  group: SearchGroup;
  kind: SearchRowKind;
  /** The id the screen opens: the topic for topic and formula rows, the record id otherwise. Element rows carry the atomic number. */
  refId: string;
  title: string;
  /** Second line, when the core can build it without localised text. null means the screen adds it. */
  meta: string | null;
}

export interface SearchGroupRows {
  group: SearchGroup;
  /** Every match in the group. */
  total: number;
  /** The rows to show: the first 3 for All, the first 50 otherwise. */
  rows: SearchRow[];
}

/** True when a scope shows a group. Mine shows memory (decks, palaces) and notes. */
export function searchGroupInScope(scope: SearchScope, group: SearchGroup): boolean {
  return scope === 'all' || scope === group || (scope === 'mine' && (group === 'memory' || group === 'notes'));
}

/** The non-empty groups in HOME-05 order. A blank query matches nothing. */
export function buildSearchGroups(source: SearchSource, scope: SearchScope, query: string): SearchGroupRows[] {
  const q = query.trim();
  if (!q) return [];
  const rows: Record<SearchGroup, SearchRow[]> = { topics: [], formulas: [], pyq: [], labs: [], memory: [], notes: [] };

  if (searchGroupInScope(scope, 'topics')) {
    for (const subject of source.subjects)
      for (const chapter of subject.chapters)
        for (const topic of chapter.topics) {
          if (!matchesQuery(topic.name, q) && !matchesQuery(chapter.name, q)) continue;
          rows.topics.push({ id: `topic:${topic.id}`, group: 'topics', kind: 'topic', refId: topic.id, title: topic.name, meta: `${subject.name} · ${chapter.name}` });
        }
  }
  if (searchGroupInScope(scope, 'formulas'))
    for (const f of source.formulas)
      if (formulaMatches({ title: f.title, latex: f.latex, spoken: f.spoken ?? '', chapter_name: f.chapterName }, q))
        rows.formulas.push({ id: `formula:${f.topicId}:${f.id}`, group: 'formulas', kind: 'formula', refId: f.topicId, title: f.label, meta: f.meta });

  const seen = new Set(rows.topics.map((row) => row.id));
  for (const hit of source.serverHits) {
    if (hit.ref_kind === 'topic' && searchGroupInScope(scope, 'topics')) {
      const id = `topic:${hit.ref_id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      rows.topics.push({ id, group: 'topics', kind: 'serverTopic', refId: hit.ref_id, title: hit.title, meta: null });
    } else if (hit.ref_kind === 'pyq' && searchGroupInScope(scope, 'pyq')) {
      rows.pyq.push({ id: `pyq:${hit.ref_id}`, group: 'pyq', kind: 'pyq', refId: hit.ref_id, title: hit.title, meta: [hit.session_label, hit.body].filter(Boolean).join(' · ') });
    }
  }

  if (searchGroupInScope(scope, 'labs')) {
    for (const lab of source.labs)
      if (matchesQuery(lab.title, q) || (lab.subject !== undefined && matchesQuery(lab.subject, q)))
        rows.labs.push({ id: `lab:${lab.id}`, group: 'labs', kind: 'lab', refId: lab.id, title: lab.title, meta: null });
    for (const element of source.elements)
      if (matchesQuery(element.name_en, q) || matchesQuery(element.symbol, q) || String(element.z).includes(q))
        rows.labs.push({ id: `element:${element.z}`, group: 'labs', kind: 'element', refId: String(element.z), title: `${element.name_en} (${element.symbol})`, meta: null });
  }

  if (searchGroupInScope(scope, 'memory')) {
    for (const deck of source.decks)
      if (!deck.deleted_at && matchesQuery(deck.title, q))
        rows.memory.push({ id: `deck:${deck.id}`, group: 'memory', kind: 'deck', refId: deck.id, title: deck.title, meta: null });
    for (const palace of source.palaces)
      if (!palace.deleted_at && matchesQuery(palace.name, q))
        rows.memory.push({ id: `palace:${palace.id}`, group: 'memory', kind: 'palace', refId: palace.id, title: palace.name, meta: null });
  }
  if (searchGroupInScope(scope, 'notes')) {
    for (const note of source.notes)
      if (!note.deleted_at && matchesQuery(note.title, q))
        rows.notes.push({ id: `note:${note.id}`, group: 'notes', kind: 'note', refId: note.id, title: note.title, meta: null });
    for (const card of source.cards)
      if (!card.deleted_at && matchesQuery(card.title, q))
        rows.notes.push({ id: `card:${card.id}`, group: 'notes', kind: 'card', refId: card.id, title: card.title, meta: null });
  }

  return SEARCH_GROUP_ORDER.flatMap((group) => {
    const all = rows[group];
    return all.length ? [{ group, total: all.length, rows: all.slice(0, scope === 'all' ? 3 : 50) }] : [];
  });
}

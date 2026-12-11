import { describe, expect, it } from 'vitest';

import { buildSearchGroups, searchGroupInScope, type SearchSource } from '../src';

const subjects = [
  { name: 'Physics', chapters: [{ name: 'Work and energy', topics: [{ id: 't-work', name: 'Work' }, { id: 't-power', name: 'Power' }] }] },
];

function source(over: Partial<SearchSource> = {}): SearchSource {
  return { subjects, formulas: [], serverHits: [], labs: [], elements: [], decks: [], palaces: [], notes: [], cards: [], ...over };
}

describe('HOME-05 search rows', () => {
  it('returns no rows for a blank query', () => {
    expect(buildSearchGroups(source(), 'all', '   ')).toEqual([]);
  });

  it('groups the matches in HOME-05 order and drops empty groups', () => {
    const groups = buildSearchGroups(
      source({
        serverHits: [{ ref_kind: 'pyq', ref_id: 'q1', title: 'Work question', session_label: '2024', body: 'Set A' }],
        labs: [{ id: 'lab-1', title: 'Work lab' }],
        palaces: [{ id: 'p1', name: 'Work palace', deleted_at: null }],
      }),
      'all',
      'work',
    );
    expect(groups.map((g) => [g.group, g.total])).toEqual([['topics', 2], ['pyq', 1], ['labs', 1], ['memory', 1]]);
    expect(groups[1]?.rows[0]).toMatchObject({ id: 'pyq:q1', kind: 'pyq', refId: 'q1', meta: '2024 · Set A' });
  });

  it('shows only the groups of the active scope', () => {
    const src = source({
      serverHits: [{ ref_kind: 'pyq', ref_id: 'q1', title: 'Work question' }],
      labs: [{ id: 'lab-1', title: 'Work lab' }],
      palaces: [{ id: 'p1', name: 'Work palace', deleted_at: null }],
      notes: [{ id: 'n1', title: 'Work note' }],
    });
    const groupsOf = (scope: Parameters<typeof buildSearchGroups>[1]) => buildSearchGroups(src, scope, 'work').map((g) => g.group);
    expect(groupsOf('topics')).toEqual(['topics']);
    expect(groupsOf('pyq')).toEqual(['pyq']);
    expect(groupsOf('labs')).toEqual(['labs']);
    expect(groupsOf('mine')).toEqual(['memory', 'notes']);
    expect(groupsOf('all')).toEqual(['topics', 'pyq', 'labs', 'memory', 'notes']);
  });

  it('defines Mine as memory and notes only', () => {
    expect(searchGroupInScope('mine', 'memory')).toBe(true);
    expect(searchGroupInScope('mine', 'notes')).toBe(true);
    expect(searchGroupInScope('mine', 'topics')).toBe(false);
    expect(searchGroupInScope('topics', 'topics')).toBe(true);
    expect(searchGroupInScope('topics', 'labs')).toBe(false);
  });

  it('caps the rows at 3 for All and 50 otherwise, and counts every match', () => {
    const labs = Array.from({ length: 60 }, (_, i) => ({ id: `lab-${i}`, title: `Work lab ${i}` }));
    const all = buildSearchGroups(source({ labs }), 'all', 'work').find((g) => g.group === 'labs');
    expect(all).toMatchObject({ group: 'labs', total: 60 });
    expect(all?.rows).toHaveLength(3);
    const labsOnly = buildSearchGroups(source({ labs }), 'labs', 'work')[0];
    expect(labsOnly).toMatchObject({ total: 60 });
    expect(labsOnly?.rows).toHaveLength(50);
  });

  it('matches a lab by its subject only when the app passes one', () => {
    const labs = [
      { id: 'a', title: 'Ohm', subject: 'Physics' },
      { id: 'b', title: 'Ohm' },
    ];
    const ids = buildSearchGroups(source({ labs }), 'labs', 'physics')[0]?.rows.map((row) => row.id);
    expect(ids).toEqual(['lab:a']);
  });

  it('matches elements by name, symbol or atomic number', () => {
    const elements = [{ z: 6, name_en: 'Carbon', symbol: 'C' }];
    const row = buildSearchGroups(source({ elements }), 'labs', '6')[0]?.rows[0];
    expect(row).toMatchObject({ id: 'element:6', kind: 'element', refId: '6', title: 'Carbon (C)', meta: null });
  });

  it('adds a server topic hit only when no topic row has its id', () => {
    const groups = buildSearchGroups(
      source({
        serverHits: [
          { ref_kind: 'topic', ref_id: 't-work', title: 'Work' },
          { ref_kind: 'topic', ref_id: 't-other', title: 'Other work' },
          { ref_kind: 'concept', ref_id: 'c1', title: 'Work concept' },
        ],
      }),
      'topics',
      'work',
    );
    const rows = groups[0]?.rows ?? [];
    expect(rows.map((row) => row.id)).toEqual(['topic:t-work', 'topic:t-power', 'topic:t-other']);
    expect(rows[2]).toMatchObject({ kind: 'serverTopic', refId: 't-other' });
  });

  it('hides deleted decks, palaces, notes and cards', () => {
    const groups = buildSearchGroups(
      source({
        decks: [{ id: 'd1', title: 'Work deck', deleted_at: '2026-01-01' }],
        palaces: [{ id: 'p1', name: 'Work palace', deleted_at: '2026-01-01' }],
        notes: [{ id: 'n1', title: 'Work note', deleted_at: null }],
        cards: [{ id: 'c1', title: 'Work card', deleted_at: '2026-01-01' }],
      }),
      'mine',
      'work',
    );
    expect(groups.map((g) => [g.group, g.total])).toEqual([['notes', 1]]);
  });

  it('matches a formula on its LaTeX and shows the app label and meta', () => {
    const formulas = [
      { topicId: 't-work', id: 'f1', title: '', label: '\\frac{1}{2} m v^2', latex: '\\frac{1}{2} m v^2', spoken: 'half m v squared', chapterName: 'Work and energy', meta: 'Physics · Work and energy' },
    ];
    const row = buildSearchGroups(source({ formulas }), 'formulas', 'v^2')[0]?.rows[0];
    expect(row).toMatchObject({ id: 'formula:t-work:f1', kind: 'formula', refId: 't-work', title: '\\frac{1}{2} m v^2', meta: 'Physics · Work and energy' });
  });
});

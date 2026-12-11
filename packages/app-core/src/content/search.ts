/**
 * HOME-05 matching, shared by mobile and web search. Accents and case do not matter.
 */

/** True when `query` appears in `text`. A blank query never matches. */
export function matchesQuery(text: string, query: string): boolean {
  // Only Latin combining marks (U+0300 to U+036F) fold; Devanagari vowel signs and virama are letters.
  const norm = (x: string) => x.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const q = norm(query.trim());
  return q.length > 0 && norm(text).includes(q);
}

/** A formula as the Formulas scope searches it (the published formula index row). */
export interface FormulaSearchItem {
  title: string;
  latex: string;
  spoken: string;
  chapter_name: string;
}

/** A formula matches when the query appears in its title, LaTeX, spoken text or chapter name. */
export function formulaMatches(item: FormulaSearchItem, query: string): boolean {
  return matchesQuery([item.title, item.latex, item.spoken, item.chapter_name].join(' '), query);
}

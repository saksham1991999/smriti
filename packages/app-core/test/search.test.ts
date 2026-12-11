import { describe, expect, it } from 'vitest';

import { formulaMatches, matchesQuery } from '../src';

const formula = { title: 'Kinetic energy', latex: '\\frac{1}{2} m v^2', spoken: 'half m v squared', chapter_name: 'Work and energy' };

describe('HOME-05 matching', () => {
  it('finds a formula by its title, LaTeX, spoken text or chapter name', () => {
    expect(formulaMatches(formula, 'kinetic')).toBe(true);
    expect(formulaMatches(formula, 'v^2')).toBe(true);
    expect(formulaMatches(formula, 'half m')).toBe(true);
    expect(formulaMatches(formula, 'work and')).toBe(true);
    expect(formulaMatches(formula, 'pressure')).toBe(false);
  });

  it('finds a formula with no title by its LaTeX', () => {
    expect(formulaMatches({ ...formula, title: '' }, 'v^2')).toBe(true);
  });

  it('ignores case and accents, and a blank query never matches', () => {
    expect(formulaMatches({ ...formula, title: 'Énergie' }, 'ENERGIE')).toBe(true);
    expect(matchesQuery('Kinetic', '   ')).toBe(false);
  });

  it('keeps Devanagari vowel signs, so different Hindi words do not match', () => {
    expect(matchesQuery('राम', 'रम')).toBe(false);
    expect(matchesQuery('रम', 'राम')).toBe(false);
    expect(matchesQuery('राम', 'राम')).toBe(true);
    expect(matchesQuery('Café', 'cafe')).toBe(true);
  });
});

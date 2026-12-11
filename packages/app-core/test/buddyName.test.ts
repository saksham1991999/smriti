import { describe, expect, it } from 'vitest';

import { buddyNameError } from '../src';

describe('buddyNameError (ONB-10, the API rule)', () => {
  it.each(['Miso', 'मीसो', 'Bubbles Two', '  Bubbles   Two  '])('accepts %j', (name) => {
    expect(buddyNameError(name)).toBeNull();
  });

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['a'.repeat(13), 'too_long'],
    ['call 9999', 'letters'],
    ['x@y.com', 'letters'],
    ['<b>', 'letters'],
  ])('rejects %j as %s', (name, reason) => {
    expect(buddyNameError(name)).toBe(reason);
  });

  it('accepts every suggested name in both languages', () => {
    for (const name of ['Miso', 'Bruno', 'Laddoo', 'Chiku', 'मीसो', 'ब्रूनो', 'लड्डू', 'चीकू']) {
      expect(buddyNameError(name)).toBeNull();
    }
  });
});

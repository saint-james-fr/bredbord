import { describe, expect, it } from 'vitest';
import { parseHole, parsePinRef } from '../src/engine/compile/intent/hole-ref.js';
import { parseOhms } from '../src/engine/compile/intent/load.js';

describe('références de trous', () => {
  it('lit la zone principale', () => {
    expect(parseHole('30e')).toEqual({ kind: 'main', col: 30, row: 'e' });
  });

  it('lit les rails', () => {
    expect(parseHole('top+12')).toEqual({ kind: 'rail', bank: 'top', polarity: '+', index: 12 });
  });

  it('refuse une colonne hors planche', () => {
    expect(() => parseHole('99a')).toThrow(/63/);
  });

  it('lit une patte de composant', () => {
    expect(parsePinRef('U1.14')).toEqual({ part: 'U1', pin: '14' });
  });
});

describe('valeurs', () => {
  it('lit les multiplicateurs', () => {
    expect(parseOhms('100k')).toBe(100_000);
    expect(parseOhms('4M7')).toBe(4_700_000);
    expect(parseOhms(220)).toBe(220);
  });
});
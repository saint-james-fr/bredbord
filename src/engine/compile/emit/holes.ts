import type { Hole } from '../board/layout.js';
import type { Row } from '../board/spec.js';
import type { HoleRef } from '../../circuit.js';

/** `30f` (compile YAML) → `f30` (bredbord saved hole name). */
export const compileHoleToBredbordName = (hole: Hole): string => {
  if (hole.kind === 'main') return `${hole.row}${hole.col}`;
  const bank = hole.bank === 'top' ? 'T' : 'B';
  return `${bank}${hole.polarity}${hole.index}`;
};

export const compileHoleToRef = (hole: Hole, boardId: string): HoleRef => ({
  board: boardId,
  hole: compileHoleToBredbordName(hole),
});

/** Invert bredbord name → compile hole (tests). */
export const bredbordNameToCompileHole = (name: string): Hole => {
  const rail = /^(T|B)(\+|-)(\d+)$/.exec(name);
  if (rail) {
    return {
      kind: 'rail',
      bank: rail[1] === 'T' ? 'top' : 'bottom',
      polarity: rail[2] as '+' | '-',
      index: Number(rail[3]),
    };
  }
  const main = /^([a-j])(\d+)$/.exec(name);
  if (!main) throw new SyntaxError(`Trou bredbord illisible : « ${name} »`);
  return { kind: 'main', col: Number(main[2]), row: main[1] as Row };
};
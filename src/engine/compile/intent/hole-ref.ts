import type { Bank, Hole, Polarity } from "../board/layout.js";
import { COLUMNS, RAIL_HOLES, ROWS, type Row } from "../board/spec.js";

/**
 * Notation des trous telle qu'on la lit sur la planche : `30e` pour la zone
 * principale, `top+12` / `bottom-4` pour les rails.
 */
const MAIN = /^(\d{1,2})([a-j])$/;
const RAIL = /^(top|bottom)([+-])(\d{1,2})$/;

export const parseHole = (text: string): Hole => {
  const main = MAIN.exec(text);
  if (main !== null) {
    const col = Number(main[1]);
    const row = main[2] as Row;
    if (col < 1 || col > COLUMNS) {
      throw new RangeError(`« ${text} » : colonne ${col} hors de 1..${COLUMNS}`);
    }
    if (!(ROWS as readonly string[]).includes(row)) {
      throw new RangeError(`« ${text} » : rangée ${row} inconnue`);
    }
    return { kind: "main", col, row };
  }

  const rail = RAIL.exec(text);
  if (rail !== null) {
    const index = Number(rail[3]);
    if (index < 1 || index > RAIL_HOLES) {
      throw new RangeError(`« ${text} » : trou de rail ${index} hors de 1..${RAIL_HOLES}`);
    }
    return {
      kind: "rail",
      bank: rail[1] as Bank,
      polarity: rail[2] as Polarity,
      index,
    };
  }

  throw new SyntaxError(`Trou illisible : « ${text} » (attendu « 30e » ou « top+12 »)`);
};

/** `U1.14` → `{ part: "U1", pin: "14" }`. Le point sépare, le reste est libre. */
export const parsePinRef = (text: string): { part: string; pin: string } => {
  const dot = text.indexOf(".");
  if (dot <= 0 || dot === text.length - 1) {
    throw new SyntaxError(`Référence de patte illisible : « ${text} » (attendu « U1.14 »)`);
  }
  return { part: text.slice(0, dot), pin: text.slice(dot + 1) };
};

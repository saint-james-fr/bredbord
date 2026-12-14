import type { Bank, Hole, Polarity } from "../board/layout.js";
import { BB830_PROFILE, type CompileBoardProfile } from "../board/profile.js";
import { ROWS, type Row } from "../board/spec.js";

/**
 * Notation des trous telle qu'on la lit sur la planche : `30e` pour la zone
 * principale, `top+12` / `bottom-4` pour les rails.
 */
const MAIN = /^(\d{1,2})([a-j])$/;
const RAIL = /^(top|bottom)([+-])(\d{1,2})$/;

export const parseHole = (text: string, profile: CompileBoardProfile = BB830_PROFILE): Hole => {
  const { columns, railHoles } = profile;
  const main = MAIN.exec(text);
  if (main !== null) {
    const col = Number(main[1]);
    const row = main[2] as Row;
    if (col < 1 || col > columns) {
      throw new RangeError(`« ${text} » : colonne ${col} hors de 1..${columns}`);
    }
    if (!(ROWS as readonly string[]).includes(row)) {
      throw new RangeError(`« ${text} » : rangée ${row} inconnue`);
    }
    return { kind: "main", col, row };
  }

  const rail = RAIL.exec(text);
  if (rail !== null) {
    const index = Number(rail[3]);
    if (index < 1 || index > railHoles) {
      throw new RangeError(`« ${text} » : trou de rail ${index} hors de 1..${railHoles}`);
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

const BOARD_SCOPED = /^([a-z][a-z0-9-]*)>(.+)$/i;

/** `card-a>30e` ou `30e` avec planche par défaut. */
export const parseBoardScopedHole = (
  text: string,
  defaultBoardId: string,
  profile: CompileBoardProfile = BB830_PROFILE,
): { boardId: string; hole: Hole } => {
  const trimmed = text.trim();
  const scoped = BOARD_SCOPED.exec(trimmed);
  const boardId = scoped?.[1] ?? defaultBoardId;
  const holeText = (scoped?.[2] ?? trimmed).trim();
  return { boardId, hole: parseHole(holeText, profile) };
};

/** `U1.14` → `{ part: "U1", pin: "14" }`. Le point sépare, le reste est libre. */
export const parsePinRef = (text: string): { part: string; pin: string } => {
  const dot = text.indexOf(".");
  if (dot <= 0 || dot === text.length - 1) {
    throw new SyntaxError(`Référence de patte illisible : « ${text} » (attendu « U1.14 »)`);
  }
  return { part: text.slice(0, dot), pin: text.slice(dot + 1) };
};

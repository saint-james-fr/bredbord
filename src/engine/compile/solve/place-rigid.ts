import type { MainHole } from "../board/layout.js";
import { COLUMNS, type Row } from "../board/spec.js";
import { anchorInBounds } from "../lvs/clearance-geometry.js";
import { pinHole, type RigidPlacement } from "../layout/parts-types.js";
import type { Netlist } from "./netlist.js";
import { Occupancy } from "./occupancy.js";

const fail = (message: string): never => {
  throw new Error(message);
};

const overlaps = (a: RigidPlacement, b: RigidPlacement): boolean => {
  const holesA = new Set(a.def.pins.map((pin) => {
    const h = pinHole(a, pin.id);
    return `${h.col}${h.row}`;
  }));
  return b.def.pins.some((pin) => {
    const h = pinHole(b, pin.id);
    return holesA.has(`${h.col}${h.row}`);
  });
};

const fitsBoard = (placement: RigidPlacement): boolean => {
  if (!anchorInBounds(placement.anchor.col)) return false;
  try {
    return placement.def.pins.every((pin) => anchorInBounds(pinHole(placement, pin.id).col));
  } catch {
    return false;
  }
};

/** Essaie une ancre ; retourne null si le boîtier déborde ou mord un voisin. */
const tryAnchor = (
  item: Netlist["rigid"][number],
  anchor: MainHole,
  placed: readonly RigidPlacement[],
): RigidPlacement | null => {
  const candidate: RigidPlacement = { ref: item.ref, def: item.def, anchor };
  if (!fitsBoard(candidate)) return null;
  if (placed.some((other) => overlaps(candidate, other))) return null;
  return candidate;
};

const scanAnchor = (
  item: Netlist["rigid"][number],
  placed: readonly RigidPlacement[],
  rows: readonly Row[],
  colFrom: number,
  colTo: number,
): RigidPlacement =>
  (() => {
    for (let col = colFrom; col <= colTo; col++) {
      for (const row of rows) {
        const hit = tryAnchor(item, { kind: "main", col, row }, placed);
        if (hit !== null) return hit;
      }
    }
    return fail(`placeur : aucune place pour « ${item.ref} » (colonnes ${colFrom}…${colTo})`);
  })();

/**
 * Ordre et fenêtres de recherche : MCU à gauche, logique au centre, marge à
 * droite pour la LED et les fils vers le jack.
 */
export const placeRigidParts = (netlist: Netlist): RigidPlacement[] => {
  const placed: RigidPlacement[] = [];
  const order = [...netlist.rigid].sort((a, b) => {
    const rank = (type: string) => (type === "pico-h" ? 0 : 1);
    return rank(a.def.type) - rank(b.def.type);
  });

  const maxRigidCol = (parts: readonly RigidPlacement[]): number =>
    parts.length === 0
      ? 0
      : Math.max(
          ...parts.flatMap((p) => p.def.pins.map((pin) => pinHole(p, pin.id).col)),
        );

  for (const item of order) {
    const placement =
      item.def.type === "pico-h"
        ? scanAnchor(item, placed, ["h"], 2, 14)
        : scanAnchor(item, placed, ["f"], Math.max(22, maxRigidCol(placed) + 4), COLUMNS - 2);
    const occ = new Occupancy();
    for (const p of placed) occ.claimRigid(p);
    occ.claimRigid(placement);
    placed.push(placement);
  }
  return placed;
};
import { formatHole, isUpperRow } from "../board/layout.js";
import { isDupontAgainstFlexLead, roomiestRowNear } from "../geometry/dupont-clearance.js";
import { pinHole, type RigidPlacement } from "../layout/parts-types.js";
import {
  anchorInBounds,
  bodyBlocksHole,
  flexMainLeads,
  horizontalBodies,
  moveMain,
  pickBodyRow,
  pickRowClearOfBodies,
  wireBlocksBodyOnRow,
  type HorizontalBody,
} from "./clearance-geometry.js";
import { checkPlacement } from "./placement.js";
import { isHole, type Circuit, type Endpoint, type FlexibleItem, type WirePlacement } from "../layout/types.js";
import type { MainHole } from "../board/layout.js";

const MAX_PASSES = 12;

const asMain = (endpoint: Endpoint): MainHole | null =>
  isHole(endpoint) && endpoint.kind === "main" ? endpoint : null;

const label = (endpoint: Endpoint): string =>
  isHole(endpoint) ? formatHole(endpoint) : endpoint.ref;

const wireMainHoles = (circuit: Circuit): MainHole[] =>
  circuit.wires.flatMap((wire) => {
    const holes: MainHole[] = [];
    const a = asMain(wire.from);
    const b = asMain(wire.to);
    if (a !== null) holes.push(a);
    if (b !== null) holes.push(b);
    return holes;
  });

const canPlaceRigid = (placement: RigidPlacement): boolean => {
  try {
    return placement.def.pins.every((pin) => {
      const hole = pinHole(placement, pin.id);
      return anchorInBounds(hole.col);
    });
  } catch {
    return false;
  }
};

const pinColumnsOf = (placement: RigidPlacement): Set<number> =>
  new Set(placement.def.pins.map((pin) => pinHole(placement, pin.id).col));

const shiftRigid = (circuit: Circuit, ref: string, dcol: number): Circuit | null => {
  const current = circuit.rigid.find((p) => p.ref === ref);
  if (current === undefined) return null;

  const nextAnchor: MainHole = {
    kind: "main",
    col: current.anchor.col + dcol,
    row: current.anchor.row,
  };
  if (!anchorInBounds(nextAnchor.col)) return null;

  const nextPlacement: RigidPlacement = { ...current, anchor: nextAnchor };
  if (!canPlaceRigid(nextPlacement)) return null;

  const oldCols = pinColumnsOf(current);
  const remap = (endpoint: Endpoint): Endpoint => {
    const main = asMain(endpoint);
    if (main === null || !oldCols.has(main.col)) return endpoint;
    const col = main.col + dcol;
    if (!anchorInBounds(col)) return endpoint;
    return { kind: "main", col, row: main.row };
  };

  return {
    ...circuit,
    rigid: circuit.rigid.map((p) => (p.ref === ref ? nextPlacement : p)),
    wires: circuit.wires.map((wire) => ({
      ...wire,
      from: remap(wire.from),
      to: remap(wire.to),
    })),
  };
};

const fixWiresUnderBodies = (
  wires: readonly WirePlacement[],
  bodies: readonly HorizontalBody[],
  fixes: string[],
): WirePlacement[] =>
  wires.map((wire) => {
    let from = wire.from;
    let to = wire.to;
    for (const end of [from, to] as Endpoint[]) {
      const main = asMain(end);
      if (main === null || !bodyBlocksHole(bodies, main)) continue;
      const row = pickRowClearOfBodies(main.col, isUpperRow(main.row), bodies, main.row);
      if (row === null || row === main.row) continue;
      const moved = moveMain(main, row);
      fixes.push(`fil : ${formatHole(main)} → ${formatHole(moved)} (sous le corps couché)`);
      if (end === from) from = moved;
      else to = moved;
    }
    return from === wire.from && to === wire.to ? wire : { ...wire, from, to };
  });

const fixHorizontalBodies = (
  flexible: readonly FlexibleItem[],
  wires: readonly MainHole[],
  fixes: string[],
): FlexibleItem[] =>
  flexible.map((item) => {
    if (item.def.type !== "resistor-axial" && item.def.type !== "led-5mm") return item;
    const [a, b] = item.at;
    const ma = asMain(a);
    const mb = asMain(b);
    if (ma === null || mb === null || ma.row !== mb.row) return item;
    const colLo = Math.min(ma.col, mb.col);
    const colHi = Math.max(ma.col, mb.col);
    if (!wireBlocksBodyOnRow(wires, ma.row, colLo, colHi)) return item;

    const row = pickBodyRow(colLo, colHi, ma.row, wires);
    if (row === null || row === ma.row) return item;

    fixes.push(
      `${item.ref} : corps au-dessus de fils sur ${ma.row} → rangée ${row} (${colLo}${row}–${colHi}${row})`,
    );
    return { ...item, at: [moveMain(ma, row), moveMain(mb, row)] };
  });

const nudgeDupontOffLeads = (hole: MainHole, leads: readonly MainHole[]): MainHole => {
  for (const lead of leads) {
    if (isDupontAgainstFlexLead(hole, lead)) {
      return { kind: "main", col: lead.col, row: roomiestRowNear(lead) };
    }
  }
  return hole;
};

const fixDupontCrowding = (
  wires: readonly WirePlacement[],
  leads: readonly MainHole[],
  fixes: string[],
): WirePlacement[] =>
  wires.map((wire) => {
    const map = (endpoint: Endpoint): Endpoint => {
      const main = asMain(endpoint);
      if (main === null) return endpoint;
      return nudgeDupontOffLeads(main, leads);
    };
    const from = map(wire.from);
    const to = map(wire.to);
    for (const [before, after] of [
      [wire.from, from],
      [wire.to, to],
    ] as const) {
      if (label(before) !== label(after)) {
        fixes.push(`fil : connecteur ${label(before)} → ${label(after)} (dégagement patte)`);
      }
    }
    return from === wire.from && to === wire.to ? wire : { ...wire, from, to };
  });

const trouOccupeCount = (circuit: Circuit): number =>
  checkPlacement(circuit).filter((f) => f.code === "trou-occupé").length;

const fixRigidOverlap = (circuit: Circuit, fixes: string[]): Circuit => {
  if (trouOccupeCount(circuit) === 0) return circuit;

  for (const rigid of circuit.rigid) {
    const before = trouOccupeCount(circuit);
    for (const delta of [1, -1, 2, -2, 3, -3, 4, -4, 5, -5]) {
      const shifted = shiftRigid(circuit, rigid.ref, delta);
      if (shifted === null) continue;
      const after = trouOccupeCount(shifted);
      if (after < before && checkPlacement(shifted).every((f) => f.code !== "ravine" && f.code !== "entraxe")) {
        fixes.push(
          `${rigid.ref} : ancre colonne ${rigid.anchor.col} → ${rigid.anchor.col + delta} (trou occupé)`,
        );
        return shifted;
      }
    }
  }
  return circuit;
};

const resolveOnce = (circuit: Circuit, fixes: string[]): Circuit => {
  const bodies = horizontalBodies(circuit.flexible);

  let next: Circuit = {
    ...circuit,
    wires: fixWiresUnderBodies(circuit.wires, bodies, fixes),
  };

  const wires2 = wireMainHoles(next);
  const flexible = fixHorizontalBodies(next.flexible, wires2, fixes);
  next = { ...next, flexible };

  const leads = flexMainLeads(next.flexible);
  next = { ...next, wires: fixDupontCrowding(next.wires, leads, fixes) };

  return fixRigidOverlap(next, fixes);
};

/**
 * Écarte composants souples, route les Dupont sur la demi-colonne, glisse les
 * boîtiers si un trou est pris deux fois. Colonnes = nœuds électriques du modèle.
 */
export const resolveClearance = (
  circuit: Circuit,
): { circuit: Circuit; fixes: readonly string[] } => {
  const fixes: string[] = [];
  let current = circuit;

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const before = fixes.length;
    current = resolveOnce(current, fixes);
    if (fixes.length === before) break;
  }

  return fixes.length === 0 ? { circuit, fixes } : { circuit: current, fixes };
};
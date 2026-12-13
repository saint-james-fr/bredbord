import {
  isUpperRow,
  mainHolesOfNode,
  railNear,
  type Hole,
  type MainHole,
  type RailHole,
} from "../board/layout.js";
import { COLUMNS, type Row } from "../board/spec.js";
import type { FlexibleItem } from "../layout/types.js";
import { pinHole, type RigidPlacement } from "../layout/parts-types.js";
import { parsePinRef } from "../intent/hole-ref.js";
import type { Netlist } from "./netlist.js";
import { netOfPin } from "./pin-index.js";
import { dupontLanding } from "./landing.js";
import { Occupancy, spanMm } from "./occupancy.js";

const fail = (message: string): never => {
  throw new Error(message);
};

const isGndFamily = (name: string): boolean => /^(GND|VSS|AGND)/i.test(name);
const isPowerFamily = (name: string): boolean => /^(VBUS|VCC|\+5V|VSYS|3V3)/i.test(name);

const rigidPinHoles = (
  rigid: readonly RigidPlacement[],
  pinRefs: readonly string[],
): MainHole[] =>
  pinRefs.flatMap((ref) => {
    const { part, pin } = parsePinRef(ref);
    const placement = rigid.find((p) => p.ref === part);
    if (placement === undefined) return [];
    try {
      return [pinHole(placement, pin)];
    } catch {
      return [];
    }
  });

const stripNeighbors = (hole: MainHole): MainHole[] =>
  mainHolesOfNode(hole.col, isUpperRow(hole.row) ? "u" : "l");

const spanOk = (def: FlexibleItem["def"], a: Hole, b: Hole): boolean => {
  if (a.kind !== "main" || b.kind !== "main") return true;
  const span = spanMm(a, b);
  return span + 0.01 >= def.minSpanMm && span - 0.01 <= def.maxSpanMm;
};

const railCandidates = (polarity: "+" | "-", bank: "top" | "bottom" = "bottom"): RailHole[] => {
  const holes: RailHole[] = [];
  for (let index = 1; index <= 50; index++) {
    holes.push({ kind: "rail", bank, polarity, index });
  }
  return holes;
};

const placeCapAcrossRails = (
  netlist: Netlist,
  item: Netlist["flexible"][number],
  rigid: readonly RigidPlacement[],
  occ: Occupancy,
): FlexibleItem => {
  const vbusPins = netlist.nets.find((n) => isPowerFamily(n.name))?.pins ?? [];
  const anchors = rigidPinHoles(rigid, vbusPins);
  const cols = anchors.map((h) => h.col);
  const col = cols.length > 0 ? Math.max(...cols) : 30;
  const plus = railNear("top", "+", col);
  const minus = railNear("top", "-", col);
  if (occ.has(plus) || occ.has(minus)) {
    return fail(`placeur : pas de place pour ${item.ref} sur les rails en colonne ${col}`);
  }
  return { ref: item.ref, def: item.def, at: [plus, minus], render: item.render };
};

const placeDiagonalToRail = (
  item: Netlist["flexible"][number],
  rigid: readonly RigidPlacement[],
  pinNets: Map<string, string>,
  occ: Occupancy,
  signalNet: string,
): FlexibleItem => {
  const anchors = rigidPinHoles(
    rigid,
    [...pinNets.entries()].filter(([, n]) => n === signalNet).map(([p]) => p),
  );
  const rail = railCandidates("-", "bottom");
  for (const anchor of anchors) {
    for (const lead of stripNeighbors(anchor)) {
      for (const r of rail) {
        const candidate: FlexibleItem = {
          ref: item.ref,
          def: item.def,
          at: [lead, r],
          render: item.render,
        };
        if (!spanOk(item.def, lead, r)) continue;
        if (occ.has(lead) || occ.has(r)) continue;
        return candidate;
      }
    }
  }
  return fail(`placeur : pas de place pour ${item.ref} (tirage vers la masse)`);
};

const placeHorizontalResistor = (
  item: Netlist["flexible"][number],
  start: MainHole,
  occ: Occupancy,
  row: Row,
  colDelta: number,
): FlexibleItem => {
  const a: MainHole = { kind: "main", col: start.col, row };
  const b: MainHole = { kind: "main", col: start.col + colDelta, row };
  if (a.col < 1 || b.col > COLUMNS) fail(`placeur : ${item.ref} déborde`);
  if (occ.has(a) || occ.has(b)) fail(`placeur : ${item.ref} mord un voisin`);
  if (!spanOk(item.def, a, b)) fail(`placeur : ${item.ref} entraxe incompatible`);
  return { ref: item.ref, def: item.def, at: [a, b], render: item.render };
};

export const placeFlexibleParts = (
  netlist: Netlist,
  rigid: readonly RigidPlacement[],
): FlexibleItem[] => {
  const pinNets = netOfPin(netlist.nets);
  const occ = new Occupancy();
  for (const p of rigid) occ.claimRigid(p);

  const u1 = rigid.find((p) => p.ref === "U1");
  const pico = rigid.find((p) => p.ref === "PICO");
  const items: FlexibleItem[] = [];

  for (const spec of netlist.flexible) {
    const leadA = `${spec.ref}.${spec.def.leads[0]}`;
    const leadB = `${spec.ref}.${spec.def.leads[1]}`;
    const netA = pinNets.get(leadA);
    const netB = pinNets.get(leadB);
    if (netA === undefined || netB === undefined) {
      fail(`placeur : pattes de ${spec.ref} absentes des nets`);
    }
    const netLeft = netA as string;
    const netRight = netB as string;

    let placed!: FlexibleItem;

    if (spec.def.type === "cap-ceramic") {
      placed = placeCapAcrossRails(netlist, spec, rigid, occ);
    } else if (
      spec.def.type === "resistor-axial" &&
      isGndFamily(netLeft) !== isGndFamily(netRight)
    ) {
      const signal = isGndFamily(netLeft) ? netRight : netLeft;
      placed = placeDiagonalToRail(spec, rigid, pinNets, occ, signal);
    } else if (spec.ref === "Rs" && u1 !== undefined) {
      const near = dupontLanding(pinHole(u1, "3"), occ.snapshot());
      placed = placeHorizontalResistor(spec, near, occ, "h", 6);
    } else if (spec.ref === "Rled" && pico !== undefined) {
      const gpio = pinHole(pico, "9");
      const startCol = Math.max(gpio.col + 34, 44);
      placed = placeHorizontalResistor(
        spec,
        { kind: "main", col: startCol, row: "j" },
        occ,
        "j",
        4,
      );
    } else if (spec.ref === "D1") {
      const ledRow: Row = "i";
      const col = items.find((i) => i.ref === "Rled")?.at[1];
      const startCol =
        col !== undefined && col.kind === "main" ? col.col + 1 : 48;
      placed = placeHorizontalResistor(
        spec,
        { kind: "main", col: startCol, row: ledRow },
        occ,
        ledRow,
        1,
      );
    } else if (spec.def.type === "resistor-axial") {
      const pinsA = rigidPinHoles(
        rigid,
        [...pinNets.entries()].filter(([, n]) => n === netLeft).map(([p]) => p),
      );
      const pinsB = rigidPinHoles(
        rigid,
        [...pinNets.entries()].filter(([, n]) => n === netRight).map(([p]) => p),
      );
      const start = pinsA[0] ?? pinsB[0] ?? fail(`placeur : ${spec.ref} sans ancrage rigide`);
      const delta = Math.min(6, Math.max(1, (pinsB[0]?.col ?? start.col + 4) - start.col));
      placed = placeHorizontalResistor(spec, start, occ, start.row, delta);
    } else {
      fail(`placeur : pas encore de stratégie pour ${spec.ref}`);
    }

    occ.claimFlexible(placed);
    items.push(placed);
  }

  return items;
};
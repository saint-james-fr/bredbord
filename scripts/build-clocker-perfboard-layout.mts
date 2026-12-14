/**
 * Deterministic, strip-aware layout + routing builder for Clocker:
 *
 *   1) 3-board perfboard desk (`2× perma1609 + 1× bb400`):
 *        circuits/clocker/clocker-perfboard-{card-a,card-b,iso,desk}.yaml
 *   2) 2-board full-breadboard bench prototype (`2× bb830`, 63 cols each):
 *        circuits/clocker/clocker-breadboard-2x830.yaml
 *
 * Refuses by construction to place two different nets on the same strip or hole,
 * avoids placing anything under Pico (rows d–g), keeps galvanic isolation strictly
 * separated across the ravine on the ISO board, and runs full LVS + placement +
 * emitted-JSON geometry audits before finishing.
 *
 * Usage: npx tsx scripts/build-clocker-perfboard-layout.mts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import {
  formatHole,
  holePosition,
  isUpperRow,
  mainHolesOfNode,
  nodeId,
  type BoardOptions,
  type Hole,
  type MainHole,
  type RailHole,
} from '../src/engine/compile/board/layout.js';
import {
  BB830_PROFILE,
  PERMA1609_PROFILE,
  type CompileBoardProfile,
} from '../src/engine/compile/board/profile.js';
import { ROWS, type Row } from '../src/engine/compile/board/spec.js';
import { isDupontAgainstFlexLead } from '../src/engine/compile/geometry/dupont-clearance.js';
import {
  boardOptionsFromDoc,
  docToNetlist,
  type NetlistDoc,
  type PlacementValue,
} from '../src/engine/compile/intent/parse-doc.js';
import { boardHole } from '../src/engine/compile/layout/board-endpoint.js';
import { pinHole, type FlexiblePart, type RigidPlacement } from '../src/engine/compile/layout/parts-types.js';
import {
  isBoardHole,
  type Circuit,
  type Endpoint,
  type FlexibleItem,
  type WirePlacement,
} from '../src/engine/compile/layout/types.js';
import { bodyBlocksHole, horizontalBodies } from '../src/engine/compile/lvs/clearance-geometry.js';
import { extractNets } from '../src/engine/compile/lvs/extract.js';
import { runLvs } from '../src/engine/compile/lvs/lvs.js';
import { checkPlacement } from '../src/engine/compile/lvs/placement.js';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';
import { holeKey as circuitHoleKey } from '../src/engine/circuit.js';
import { coveredHoles } from '../src/view/covered.js';

type RailMap = Partial<Record<'top+' | 'top-' | 'bottom+' | 'bottom-', string>>;

type LayoutSpec = {
  profile: CompileBoardProfile;
  boards: readonly string[];
  isoBoards: ReadonlySet<string>;
  picoBoard?: string;
  picoColRange?: readonly [number, number];
  rigidAnchors: Readonly<Record<string, { board: string; at: string }>>;
  flexBoard: Readonly<Record<string, string>>;
  boardRails: Readonly<Record<string, RailMap>>;
};

const NC_OWNER = '__NC__';

// ---- 1) 3-board perfboard spec (2× perma1609 + 1× bb400) ----

const PERF_RIGID: Readonly<Record<string, { board: string; at: string }>> = {
  A1: { board: 'card-a', at: '1h' },
  U1: { board: 'card-a', at: '21f' },
  RV1: { board: 'card-a', at: '28b' },

  U10: { board: 'card-b', at: '1f' },
  Q1: { board: 'card-b', at: '10g' },
  U8: { board: 'card-b', at: '15f' },
  U2: { board: 'card-b', at: '21f' },

  U9: { board: 'board-iso', at: '1f' },
  U3: { board: 'board-iso', at: '5f' },
  U4: { board: 'board-iso', at: '10f' },
  U5: { board: 'board-iso', at: '15f' },
  U6: { board: 'board-iso', at: '20f' },
  U7: { board: 'board-iso', at: '25f' },
};

const PERF_FLEX: Readonly<Record<string, string>> = {
  D1: 'card-a', R8: 'card-a', R21: 'card-a', R22: 'card-a', R23: 'card-a',
  R24: 'card-a', R27: 'card-a', C1: 'card-a', C14: 'card-a', C15: 'card-a',

  D2: 'card-b', R6: 'card-b', R7: 'card-b', R9: 'card-b', R10: 'card-b',
  R25: 'card-b', R26: 'card-b', R28: 'card-b', C2: 'card-b', C12: 'card-b',
  C13: 'card-b', C16: 'card-b',

  R1: 'board-iso', R2: 'board-iso', R3: 'board-iso', R4: 'board-iso', R5: 'board-iso',
  R11: 'board-iso', R12: 'board-iso', R13: 'board-iso', R14: 'board-iso', R15: 'board-iso',
  R29: 'board-iso', C3: 'board-iso', C4: 'board-iso', C5: 'board-iso', C6: 'board-iso',
  C7: 'board-iso', C8: 'board-iso', C9: 'board-iso', C10: 'board-iso', C11: 'board-iso',
};

const PERF_RAILS: Readonly<Record<string, RailMap>> = {
  'card-a': { 'top+': 'VBUS', 'top-': 'GND', 'bottom+': 'VBUS', 'bottom-': 'GND' },
  'card-b': { 'top+': 'VBUS', 'top-': 'GND', 'bottom+': 'VBUS', 'bottom-': 'GND' },
  'board-iso': { 'top+': '+5V_ISO', 'top-': 'GND_ISO', 'bottom+': 'VBUS', 'bottom-': 'GND' },
};

// ---- 2) 2-board full-breadboard bench prototype (2× bb830, 63 cols each) ----

const BB830_RIGID: Readonly<Record<string, { board: string; at: string }>> = {
  // bb-mcu: Pico cols 1–20, U1 23–29, U2 32–38, U10 41–47, Q1 49–51 lower, U8 54–56, RV1 59–61 row b
  A1: { board: 'bb-mcu', at: '1h' },
  U1: { board: 'bb-mcu', at: '23f' },
  U2: { board: 'bb-mcu', at: '32f' },
  U10: { board: 'bb-mcu', at: '41f' },
  Q1: { board: 'bb-mcu', at: '49g' },
  U8: { board: 'bb-mcu', at: '54f' },
  RV1: { board: 'bb-mcu', at: '59b' },

  // bb-iso: B0505S cols 3–4, 5× TLP2355 spaced cleanly every 10 columns across cols 10–52
  U9: { board: 'bb-iso', at: '3f' },
  U3: { board: 'bb-iso', at: '10f' },
  U4: { board: 'bb-iso', at: '20f' },
  U5: { board: 'bb-iso', at: '30f' },
  U6: { board: 'bb-iso', at: '40f' },
  U7: { board: 'bb-iso', at: '50f' },
};

const BB830_FLEX: Readonly<Record<string, string>> = {
  D1: 'bb-mcu', R8: 'bb-mcu', R21: 'bb-mcu', R22: 'bb-mcu', R23: 'bb-mcu',
  R24: 'bb-mcu', R27: 'bb-mcu', C1: 'bb-mcu', C14: 'bb-mcu', C15: 'bb-mcu',
  D2: 'bb-mcu', R6: 'bb-mcu', R7: 'bb-mcu', R9: 'bb-mcu', R10: 'bb-mcu',
  R25: 'bb-mcu', R26: 'bb-mcu', R28: 'bb-mcu', C2: 'bb-mcu', C12: 'bb-mcu',
  C13: 'bb-mcu', C16: 'bb-mcu',

  R1: 'bb-iso', R2: 'bb-iso', R3: 'bb-iso', R4: 'bb-iso', R5: 'bb-iso',
  R11: 'bb-iso', R12: 'bb-iso', R13: 'bb-iso', R14: 'bb-iso', R15: 'bb-iso',
  R29: 'bb-iso', C3: 'bb-iso', C4: 'bb-iso', C5: 'bb-iso', C6: 'bb-iso',
  C7: 'bb-iso', C8: 'bb-iso', C9: 'bb-iso', C10: 'bb-iso', C11: 'bb-iso',
};

const BB830_RAILS: Readonly<Record<string, RailMap>> = {
  'bb-mcu': { 'top+': 'VBUS', 'top-': 'GND', 'bottom+': 'VBUS', 'bottom-': 'GND' },
  'bb-iso': { 'top+': '+5V_ISO', 'top-': 'GND_ISO', 'bottom+': 'VBUS', 'bottom-': 'GND' },
};

const BB830_OFF_BOARD_POS: Readonly<Record<string, { x: number; y: number; z: number }>> = {
  J1: { x: -53, y: 0, z: -120 },
  J2: { x: -28, y: 0, z: -120 },
  J3: { x: -3, y: 0, z: -120 },
  J4: { x: 22, y: 0, z: -120 },
  J5: { x: 47, y: 0, z: -120 },
  J6: { x: 108, y: 0, z: -16 },
  J7: { x: 108, y: 0, z: 16 },
};

const parseMainHole = (text: string): MainHole => {
  const m = /^(\d+)([a-j])$/.exec(text);
  if (!m) throw new Error(`Invalid main hole ${text}`);
  return { kind: 'main', col: Number(m[1]), row: m[2] as Row };
};

const solveDocument = (
  doc: NetlistDoc,
  spec: LayoutSpec,
): {
  placement: Record<string, PlacementValue>;
  wires: [string, string][];
} => {
  const opts: BoardOptions = { profile: spec.profile };
  const cols = spec.profile.columns;
  const railHoles = spec.profile.railHoles;
  const netlist = docToNetlist(doc);
  const multiBoard = spec.boards.length > 1;

  const distMm = (a: Hole, b: Hole): number => {
    const pa = holePosition(a, opts);
    const pb = holePosition(b, opts);
    return Math.hypot(pa.x - pb.x, pa.z - pb.z);
  };
  const holeKey = (board: string, hole: Hole): string => `${board}:${formatHole(hole)}`;
  const stripKey = (board: string, hole: Hole): string => `${board}:${nodeId(hole, opts)}`;

  const isUnderPico = (board: string, hole: Hole): boolean => {
    if (board !== spec.picoBoard || !spec.picoColRange || hole.kind !== 'main') return false;
    const [cLo, cHi] = spec.picoColRange;
    if (hole.col < cLo || hole.col > cHi) return false;
    return hole.row === 'd' || hole.row === 'e' || hole.row === 'f' || hole.row === 'g';
  };

  const allBoardHoles = (board: string): Hole[] => {
    const out: Hole[] = [];
    for (let col = 1; col <= cols; col++) {
      for (const row of ROWS) {
        const h: MainHole = { kind: 'main', col, row };
        if (!isUnderPico(board, h)) out.push(h);
      }
    }
    for (const bank of ['top', 'bottom'] as const) {
      for (const polarity of ['+', '-'] as const) {
        for (let index = 1; index <= railHoles; index++) {
          out.push({ kind: 'rail', bank, polarity, index });
        }
      }
    }
    return out;
  };

  const isRailPair = (board: string, netA: string, netB: string): boolean => {
    const rails = Object.values(spec.boardRails[board] ?? {});
    return rails.includes(netA) && rails.includes(netB);
  };

  const declaredNetOfPin = new Map<string, string>();
  for (const net of netlist.nets) {
    for (const pin of net.pins) declaredNetOfPin.set(pin, net.name);
  }
  const ncSet = new Set(netlist.unconnected);

  const stripOwner = new Map<string, string>();
  const usedHoles = new Set<string>();
  const blockedByBody = new Set<string>();
  const flexLeadsByBoard = new Map<string, MainHole[]>();
  const rigidPlacements: RigidPlacement[] = [];
  const flexPlacements: FlexibleItem[] = [];

  /** Point-to-segment distance in XZ plane (mm) for checking axial/disc bodies over holes. */
  const pointToSegMm = (
    px: number,
    pz: number,
    ax: number,
    az: number,
    bx: number,
    bz: number,
  ): number => {
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    if (len2 < 1e-6) return Math.hypot(px - ax, pz - az);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
  };

  const holesCoveredByFlexSegment = (board: string, a: Hole, b: Hole): MainHole[] => {
    const pa = holePosition(a, opts);
    const pb = holePosition(b, opts);
    const minX = Math.min(pa.x, pb.x) - 1.5;
    const maxX = Math.max(pa.x, pb.x) + 1.5;
    const minZ = Math.min(pa.z, pb.z) - 1.5;
    const maxZ = Math.max(pa.z, pb.z) + 1.5;
    const out: MainHole[] = [];
    const keyA = formatHole(a);
    const keyB = formatHole(b);
    for (let col = 1; col <= cols; col++) {
      const cx = holePosition({ kind: 'main', col, row: 'a' }, opts).x;
      if (cx < minX || cx > maxX) continue;
      for (const row of ROWS) {
        const h: MainHole = { kind: 'main', col, row };
        const ph = holePosition(h, opts);
        if (ph.z < minZ || ph.z > maxZ) continue;
        const fk = formatHole(h);
        if (fk === keyA || fk === keyB) continue;
        if (pointToSegMm(ph.x, ph.z, pa.x, pa.z, pb.x, pb.z) < 1.35) {
          out.push(h);
        }
      }
    }
    return out;
  };

  const markRigidBodyBlocked = (placed: RigidPlacement) => {
    const pinHoles = placed.def.pins.map((pin) => pinHole(placed, pin.id));
    const colMin = Math.min(...pinHoles.map((h) => h.col));
    const colMax = Math.max(...pinHoles.map((h) => h.col));
    const rowIndices = pinHoles.map((h) => ROWS.indexOf(h.row));
    const rowMin = Math.min(...rowIndices);
    const rowMax = Math.max(...rowIndices);
    // Interior rows between two pin rows (e.g. d–g under Pico).
    for (let col = colMin; col <= colMax; col++) {
      for (let r = rowMin + 1; r < rowMax; r++) {
        blockedByBody.add(holeKey(placed.boardId, { kind: 'main', col, row: ROWS[r]! }));
      }
    }
    // Potentiometer 9×9 mm square body covers ±1 row and ±1 col around its center pin.
    if (placed.def.type === 'potentiometer') {
      const centerCol = placed.anchor.col + 1;
      const centerRowIdx = ROWS.indexOf(placed.anchor.row);
      for (let col = Math.max(1, centerCol - 1); col <= Math.min(cols, centerCol + 1); col++) {
        for (let r = Math.max(0, centerRowIdx - 1); r <= Math.min(ROWS.length - 1, centerRowIdx + 1); r++) {
          const h: MainHole = { kind: 'main', col, row: ROWS[r]! };
          if (!pinHoles.some((ph) => ph.col === h.col && ph.row === h.row)) {
            blockedByBody.add(holeKey(placed.boardId, h));
          }
        }
      }
    }
  };

  // 1. Pre-claim power rails.
  for (const board of spec.boards) {
    for (const [railTag, netName] of Object.entries(spec.boardRails[board] ?? {})) {
      if (!netName) continue;
      const bank = railTag.startsWith('top') ? 'top' : 'bottom';
      const polarity = railTag.endsWith('+') ? '+' : '-';
      const sample: RailHole = { kind: 'rail', bank, polarity, index: 1 };
      stripOwner.set(stripKey(board, sample), netName);
    }
  }

  const claimStrip = (board: string, hole: Hole, owner: string, why: string) => {
    const sk = stripKey(board, hole);
    const existing = stripOwner.get(sk);
    if (existing !== undefined && existing !== owner) {
      throw new Error(`Strip collision at ${sk}: ${existing} vs ${owner} (${why})`);
    }
    stripOwner.set(sk, owner);
  };

  // 2. Place all rigid parts.
  const placementOut: Record<string, PlacementValue> = {};
  for (const item of netlist.rigid) {
    const anchorSpec = spec.rigidAnchors[item.ref];
    if (!anchorSpec) throw new Error(`Missing rigid anchor for ${item.ref}`);
    const anchor = parseMainHole(anchorSpec.at);
    const placed: RigidPlacement = {
      ref: item.ref,
      def: item.def,
      boardId: anchorSpec.board,
      anchor,
    };
    rigidPlacements.push(placed);
    placementOut[item.ref] = multiBoard
      ? { board: anchorSpec.board, at: anchorSpec.at }
      : anchorSpec.at;

    for (const pin of item.def.pins) {
      const pinRef = `${item.ref}.${pin.id}`;
      const h = pinHole(placed, pin.id);
      const hk = holeKey(anchorSpec.board, h);
      if (usedHoles.has(hk)) throw new Error(`Hole collision at ${hk} for ${pinRef}`);
      usedHoles.add(hk);
      const net = declaredNetOfPin.get(pinRef);
      const owner = net ?? (ncSet.has(pinRef) ? NC_OWNER : `__UNDECLARED_${pinRef}__`);
      claimStrip(anchorSpec.board, h, owner, pinRef);
    }
    markRigidBodyBlocked(placed);
  }

  // 3. Place flexible parts with strip-aware search.
  const boardHolesCache = new Map(spec.boards.map((b) => [b, allBoardHoles(b)]));

  const netStripsOnBoard = (board: string, net: string): Set<string> => {
    const out = new Set<string>();
    for (const [sk, owner] of stripOwner) {
      if (owner === net && sk.startsWith(`${board}:`)) out.add(sk);
    }
    return out;
  };

  const flexPriority = (item: (typeof netlist.flexible)[number]): number => {
    const board = spec.flexBoard[item.ref]!;
    const n0 = declaredNetOfPin.get(`${item.ref}.${item.def.leads[0]}`) ?? '';
    const n1 = declaredNetOfPin.get(`${item.ref}.${item.def.leads[1]}`) ?? '';
    if (isRailPair(board, n0, n1)) return 0;
    const h0 = netStripsOnBoard(board, n0).size > 0 ? 1 : 0;
    const h1 = netStripsOnBoard(board, n1).size > 0 ? 1 : 0;
    return 3 - (h0 + h1);
  };

  const sortedFlex = [...netlist.flexible].sort((a, b) => flexPriority(a) - flexPriority(b));

  const holesOfNetOrFree = (board: string, net: string, allowRail: boolean): Hole[] => {
    const holes = boardHolesCache.get(board)!;
    const out: Hole[] = [];
    for (const h of holes) {
      const hk = holeKey(board, h);
      if (usedHoles.has(hk) || blockedByBody.has(hk)) continue;
      if (h.kind === 'rail' && !allowRail) continue;
      const owner = stripOwner.get(stripKey(board, h));
      if (owner === net || owner === undefined) out.push(h);
    }
    return out;
  };

  const mainHorizontalBodies = (board: string) =>
    horizontalBodies(flexPlacements.filter((f) => f.boardId === board));

  const spanIsLegal = (def: FlexiblePart, a: Hole, b: Hole): boolean => {
    const d = distMm(a, b);
    return d >= def.minSpanMm - 0.01 && d <= def.maxSpanMm + 0.01;
  };

  const rowCost = (h: Hole): number => {
    if (h.kind === 'rail') return 0;
    const pref: Record<Row, number> = {
      a: 1, b: 2, c: 4, d: 5, e: 6,
      f: 6, g: 5, h: 4, i: 2, j: 1,
    };
    return pref[h.row];
  };

  const pickFlexPair = (
    board: string,
    ref: string,
    def: FlexiblePart,
    net0: string,
    net1: string,
  ): [Hole, Hole] => {
    const rails = Object.values(spec.boardRails[board] ?? {});
    const allowRail0 = rails.includes(net0);
    const allowRail1 = rails.includes(net1);
    const existingBodies = mainHorizontalBodies(board);

    const cand0 = holesOfNetOrFree(board, net0, allowRail0);
    const cand1 = holesOfNetOrFree(board, net1, allowRail1);

    const prioritize = (cands: Hole[], net: string): Hole[] => {
      const owned = cands.filter((h) => stripOwner.get(stripKey(board, h)) === net);
      const free = cands.filter((h) => stripOwner.get(stripKey(board, h)) === undefined);
      const keepPerStrip = (list: Hole[], limit: number) => {
        const counts = new Map<string, number>();
        const out: Hole[] = [];
        for (const h of list.sort((a, b) => rowCost(a) - rowCost(b))) {
          const sk = stripKey(board, h);
          const c = counts.get(sk) ?? 0;
          if (c < limit) {
            counts.set(sk, c + 1);
            out.push(h);
          }
        }
        return out;
      };
      return [...keepPerStrip(owned, 5), ...keepPerStrip(free, 5)];
    };

    const list0 = prioritize(cand0, net0);
    const list1 = prioritize(cand1, net1);

    const anchorXs: number[] = [];
    for (const p of rigidPlacements) {
      if (p.boardId !== board) continue;
      for (const pin of p.def.pins) {
        const n = declaredNetOfPin.get(`${p.ref}.${pin.id}`);
        if (n === net0 || n === net1) {
          anchorXs.push(holePosition(pinHole(p, pin.id), opts).x);
        }
      }
    }
    const targetX =
      anchorXs.length > 0 ? anchorXs.reduce((a, b) => a + b, 0) / anchorXs.length : 0;

    let best: { pair: [Hole, Hole]; score: number } | null = null;

    for (const a of list0) {
      const skA = stripKey(board, a);
      const ownedA = stripOwner.get(skA) === net0;
      if (a.kind === 'main' && bodyBlocksHole(existingBodies, a)) continue;
      for (const b of list1) {
        const skB = stripKey(board, b);
        if (skA === skB) continue;
        if (b.kind === 'main' && bodyBlocksHole(existingBodies, b)) continue;
        if (!spanIsLegal(def, a, b)) continue;

        // Avoid placing ANY axial/disc flex body over an already-used hole (horizontal, vertical, or diagonal).
        const coveredNow = holesCoveredByFlexSegment(board, a, b);
        if (coveredNow.some((h) => usedHoles.has(holeKey(board, h)))) continue;

        const ownedB = stripOwner.get(skB) === net1;
        const pa = holePosition(a, opts);
        const pb = holePosition(b, opts);
        const d = Math.hypot(pa.x - pb.x, pa.z - pb.z);
        const midX = (pa.x + pb.x) / 2;

        let isoPenalty = 0;
        if (spec.isoBoards.has(board)) {
          const isIsoNet = (n: string) => /(_ISO|_OUT)$/.test(n);
          const isUpperSide = (h: Hole) =>
            h.kind === 'rail' ? h.bank === 'top' : isUpperRow(h.row);
          if (isIsoNet(net0) !== isUpperSide(a)) isoPenalty += 500;
          if (isIsoNet(net1) !== isUpperSide(b)) isoPenalty += 500;
        }

        const reuseBonus = (ownedA ? -40 : 0) + (ownedB ? -40 : 0);
        const railCapBonus =
          (def.type === 'cap-ceramic' || def.type === 'cap-electrolytic') &&
          a.kind === 'rail' &&
          b.kind === 'rail'
            ? -60
            : 0;
        const alignmentBonus =
          a.kind === 'main' && b.kind === 'main' && (a.row === b.row || a.col === b.col) ? -5 : 0;

        const score =
          isoPenalty +
          reuseBonus +
          railCapBonus +
          alignmentBonus +
          d * 0.8 +
          Math.abs(midX - targetX) * 0.3 +
          rowCost(a) +
          rowCost(b);

        if (best === null || score < best.score) {
          best = { pair: [a, b], score };
        }
      }
    }

    if (best === null) {
      throw new Error(
        `No valid placement for ${ref} (${def.type}) on ${board} connecting ${net0} ↔ ${net1}`,
      );
    }
    return best.pair;
  };

  for (const item of sortedFlex) {
    const board = spec.flexBoard[item.ref];
    if (!board) throw new Error(`Missing flexBoard entry for ${item.ref}`);
    const lead0 = `${item.ref}.${item.def.leads[0]}`;
    const lead1 = `${item.ref}.${item.def.leads[1]}`;
    const net0 = declaredNetOfPin.get(lead0) ?? (ncSet.has(lead0) ? `__NC_${lead0}__` : undefined);
    const net1 = declaredNetOfPin.get(lead1) ?? (ncSet.has(lead1) ? `__NC_${lead1}__` : undefined);
    if (!net0 || !net1) {
      throw new Error(`${item.ref}: lead missing from declared nets (${net0}, ${net1})`);
    }
    const [h0, h1] = pickFlexPair(board, item.ref, item.def, net0, net1);
    usedHoles.add(holeKey(board, h0));
    usedHoles.add(holeKey(board, h1));
    for (const h of holesCoveredByFlexSegment(board, h0, h1)) {
      blockedByBody.add(holeKey(board, h));
    }
    claimStrip(board, h0, net0, lead0);
    claimStrip(board, h1, net1, lead1);
    if (h0.kind === 'main') {
      flexLeadsByBoard.set(board, [...(flexLeadsByBoard.get(board) ?? []), h0]);
    }
    if (h1.kind === 'main') {
      flexLeadsByBoard.set(board, [...(flexLeadsByBoard.get(board) ?? []), h1]);
    }

    flexPlacements.push({
      ref: item.ref,
      def: item.def,
      boardId: board,
      at: [h0, h1],
      render: item.render,
    });
    const atPair: [string, string] = [formatHole(h0), formatHole(h1)];
    placementOut[item.ref] = multiBoard ? { board, at: atPair } : atPair;
  }

  // 4. Route wires cleanly (with zero duplicate strip-to-rail wires!).
  const wires: WirePlacement[] = [];
  const addWire = (from: Endpoint, to: Endpoint) => {
    if (isBoardHole(from)) usedHoles.add(holeKey(from.boardId, from.hole));
    if (isBoardHole(to)) usedHoles.add(holeKey(to.boardId, to.hole));
    wires.push({ from, to, role: 'signal' });
  };

  const freeRailHole = (
    board: string,
    bank: 'top' | 'bottom',
    polarity: '+' | '-',
    preferIndex: number,
  ): RailHole => {
    for (let delta = 0; delta < railHoles; delta++) {
      for (const idx of [preferIndex - delta, preferIndex + delta]) {
        if (idx < 1 || idx > railHoles) continue;
        const h: RailHole = { kind: 'rail', bank, polarity, index: idx };
        if (!usedHoles.has(holeKey(board, h))) return h;
      }
    }
    throw new Error(`No free rail hole on ${board}:${bank}${polarity}`);
  };

  // Strap top/bottom rails ONLY on MCU boards (NEVER on ISO boards!); offset - strap by 2 holes from + strap so wires don't stack.
  for (const board of spec.boards) {
    if (spec.isoBoards.has(board)) continue;
    addWire(
      boardHole(board, freeRailHole(board, 'top', '+', railHoles)),
      boardHole(board, freeRailHole(board, 'bottom', '+', railHoles)),
    );
    addWire(
      boardHole(board, freeRailHole(board, 'top', '-', Math.max(1, railHoles - 2))),
      boardHole(board, freeRailHole(board, 'bottom', '-', Math.max(1, railHoles - 2))),
    );
  }

  const pinEndpoint = (pinRef: string): Endpoint => {
    const dot = pinRef.indexOf('.');
    const ref = pinRef.slice(0, dot);
    const pin = pinRef.slice(dot + 1);
    const r = rigidPlacements.find((p) => p.ref === ref);
    if (r) return boardHole(r.boardId, pinHole(r, pin));
    const f = flexPlacements.find((p) => p.ref === ref);
    if (f) {
      const idx = f.def.leads.indexOf(pin as (typeof f.def.leads)[number]);
      return boardHole(f.boardId, f.at[idx]!);
    }
    return { kind: 'off-board', ref: pinRef };
  };

  const bodiesByBoard = new Map(spec.boards.map((b) => [b, mainHorizontalBodies(b)]));

  const pickFreeHoleInStrip = (
    board: string,
    hole: Hole,
    allowAdjacentToFlex: boolean,
  ): Hole | null => {
    if (hole.kind === 'rail') {
      for (let i = 1; i <= railHoles; i++) {
        const h: RailHole = { kind: 'rail', bank: hole.bank, polarity: hole.polarity, index: i };
        if (!usedHoles.has(holeKey(board, h))) return h;
      }
      return null;
    }
    const half = isUpperRow(hole.row) ? 'u' : 'l';
    const stripAll = mainHolesOfNode(hole.col, half);
    const occupiedRowsInStrip = stripAll
      .filter((h) => usedHoles.has(holeKey(board, h)) || blockedByBody.has(holeKey(board, h)))
      .map((h) => ROWS.indexOf(h.row));
    const candidates = stripAll.filter((h) => {
      const hk = holeKey(board, h);
      return !isUnderPico(board, h) && !usedHoles.has(hk) && !blockedByBody.has(hk);
    });
    const bodies = bodiesByBoard.get(board) ?? [];
    const leads = flexLeadsByBoard.get(board) ?? [];
    const scored = candidates
      .filter((h) => !bodyBlocksHole(bodies, h))
      .map((h) => {
        const adjacent = leads.some((l) => isDupontAgainstFlexLead(h, l));
        const rIdx = ROWS.indexOf(h.row);
        // Maximize minimum row distance from every occupied/body hole on this strip (exploit full 5-hole strip!).
        const minRowGap =
          occupiedRowsInStrip.length > 0
            ? Math.min(...occupiedRowsInStrip.map((o) => Math.abs(rIdx - o)))
            : 4;
        return { h, adjacent, cost: (adjacent ? 100 : 0) - minRowGap * 12 + rowCost(h) };
      })
      .filter((c) => allowAdjacentToFlex || !c.adjacent)
      .sort((a, b) => a.cost - b.cost);
    return scored[0]?.h ?? null;
  };

  const pickLandingForIsland = (pins: readonly string[], preferredBoard?: string): Endpoint => {
    const eps = pins.map(pinEndpoint);
    const sortedBoardEps = eps
      .filter(isBoardHole)
      .sort((a, b) => {
        const pa = preferredBoard && a.boardId === preferredBoard ? 0 : 1;
        const pb = preferredBoard && b.boardId === preferredBoard ? 0 : 1;
        if (pa !== pb) return pa - pb;
        const ra = a.hole.kind === 'rail' ? 0 : 1;
        const rb = b.hole.kind === 'rail' ? 0 : 1;
        return ra - rb;
      });

    for (const allowAdj of [false, true]) {
      for (const ep of sortedBoardEps) {
        const free = pickFreeHoleInStrip(ep.boardId, ep.hole, allowAdj);
        if (free) return boardHole(ep.boardId, free);
      }
    }
    const off = eps.find((e) => !isBoardHole(e));
    if (off) return off;
    throw new Error(`No free landing hole for island {${pins.join(', ')}}`);
  };

  const currentCircuit = (): Circuit => ({
    name: netlist.name,
    ...(netlist.source === undefined ? {} : { source: netlist.source }),
    rigid: rigidPlacements,
    flexible: flexPlacements,
    offBoard: [...netlist.offBoard],
    wires,
    nets: [...netlist.nets],
    unconnected: [...netlist.unconnected],
  });

  // Connect each main-hole power strip ONCE to its board's nearest rail (no redundant wires!).
  const stripsWiredToRail = new Set<string>();
  for (const board of spec.boards) {
    for (const [railTag, netName] of Object.entries(spec.boardRails[board] ?? {})) {
      if (!netName) continue;
      const declared = netlist.nets.find((n) => n.name === netName);
      if (!declared) continue;
      const bank = railTag.startsWith('top') ? 'top' : 'bottom';
      const polarity = railTag.endsWith('+') ? '+' : '-';

      for (const pin of declared.pins) {
        const ep = pinEndpoint(pin);
        if (!isBoardHole(ep) || ep.boardId !== board || ep.hole.kind !== 'main') continue;
        const wantBank = isUpperRow(ep.hole.row) ? 'top' : 'bottom';
        if (!spec.isoBoards.has(board) && bank !== wantBank) continue;

        const sk = stripKey(board, ep.hole);
        if (stripsWiredToRail.has(sk)) continue;

        const landing =
          pickFreeHoleInStrip(board, ep.hole, false) ?? pickFreeHoleInStrip(board, ep.hole, true);
        if (!landing) continue;
        const nearIdx = Math.min(railHoles, Math.max(1, Math.round((ep.hole.col / cols) * railHoles)));
        const rHole = freeRailHole(board, bank, polarity, nearIdx);
        addWire(boardHole(board, landing), boardHole(board, rHole));
        stripsWiredToRail.add(sk);
      }
    }
  }

  // Bridge all remaining disconnected islands of every declared net.
  for (const net of netlist.nets) {
    for (let guard = 0; guard < 60; guard++) {
      const ext = extractNets(currentCircuit(), opts);
      const groups = new Map<string, string[]>();
      for (const pin of net.pins) {
        const id = ext.netOfPin.get(pin);
        if (id === undefined) continue;
        groups.set(id, [...(groups.get(id) ?? []), pin]);
      }
      if (groups.size <= 1) break;

      const islands = [...groups.values()].sort((a, b) => {
        const aOnBoard = a.some((p) => isBoardHole(pinEndpoint(p))) ? 0 : 1;
        const bOnBoard = b.some((p) => isBoardHole(pinEndpoint(p))) ? 0 : 1;
        if (aOnBoard !== bOnBoard) return aOnBoard - bOnBoard;
        return b.length - a.length;
      });

      const primary = islands[0]!;
      const secondary = islands[1]!;

      const primaryBoards = new Set(
        primary.map(pinEndpoint).filter(isBoardHole).map((e) => e.boardId),
      );
      const secondaryBoard = secondary.map(pinEndpoint).filter(isBoardHole).map((e) => e.boardId)[0];
      const prefBoard = secondaryBoard && primaryBoards.has(secondaryBoard) ? secondaryBoard : undefined;

      const fromEp = pickLandingForIsland(primary, prefBoard);
      const toEp = pickLandingForIsland(secondary, prefBoard);
      addWire(fromEp, toEp);
    }
  }

  const finalCircuit = currentCircuit();
  const lvs = runLvs(finalCircuit, boardOptionsFromDoc(doc));
  const placeFindings = checkPlacement(finalCircuit, boardOptionsFromDoc(doc)).filter(
    (f) => f.severity === 'error',
  );
  if (lvs.findings.length > 0 || placeFindings.length > 0) {
    const msgs = [
      ...lvs.findings.map((f) => `LVS ${f.severity} [${f.code}] ${f.ref}: ${f.message}`),
      ...placeFindings.map((f) => `PLACE ${f.severity} [${f.code}] ${f.ref}: ${f.message}`),
    ];
    throw new Error(`Verification failed for ${doc.name}:\n${msgs.join('\n')}`);
  }

  const formatEp = (ep: Endpoint): string => {
    if (!isBoardHole(ep)) return ep.ref;
    const h = formatHole(ep.hole);
    return multiBoard ? `${ep.boardId}>${h}` : h;
  };

  return {
    placement: placementOut,
    wires: wires.map((w) => [formatEp(w.from), formatEp(w.to)]),
  };
};

/** Full post-compile audit on the emitted CircuitDoc: 0 LVS, 0 hole collisions, 0 wires under Pico. */
const auditEmittedYaml = (yamlText: string, label: string, spec: LayoutSpec): void => {
  const { doc, lvs, layout } = compileFromYaml(yamlText);
  if (lvs.findings.length > 0) {
    throw new Error(`${label}: LVS findings after compileFromYaml`);
  }
  const placeErrors = checkPlacement(layout, { profile: spec.profile }).filter(
    (f) => f.severity === 'error',
  );
  if (placeErrors.length > 0) {
    throw new Error(
      `${label}: placement errors after compileFromYaml:\n${placeErrors.map((f) => f.message).join('\n')}`,
    );
  }
  const holes = new Map<string, string[]>();
  for (const p of doc.parts) {
    p.pins.forEach((pin, i) => {
      if (/^J\d/.test(pin.board)) return;
      const k = `${pin.board}:${pin.hole}`;
      holes.set(k, [...(holes.get(k) ?? []), `${p.id}[${i}]`]);
    });
  }
  for (const w of doc.wires) {
    for (const end of [w.a, w.b]) {
      if (/^J\d/.test(end.board)) continue;
      const k = `${end.board}:${end.hole}`;
      holes.set(k, [...(holes.get(k) ?? []), w.id]);
      if (spec.picoBoard && spec.picoColRange && end.board === spec.picoBoard) {
        const m = /^([d-g])(\d+)$/.exec(end.hole);
        if (m && Number(m[2]) >= spec.picoColRange[0] && Number(m[2]) <= spec.picoColRange[1]) {
          throw new Error(`${label}: wire ${w.id} landed under Pico at ${end.board}:${end.hole}`);
        }
      }
    }
  }
  const collisions = [...holes.entries()].filter(([, users]) => users.length > 1);
  if (collisions.length > 0) {
    throw new Error(
      `${label}: hole collisions in emitted JSON: ${collisions.map(([k, u]) => `${k}=${u.join(',')}`).join('; ')}`,
    );
  }

  // Real 3D body-clearance audit using bredbord's own coveredHoles() engine!
  const covered = coveredHoles(doc);
  const bodyViolations: string[] = [];
  for (const w of doc.wires) {
    for (const end of [w.a, w.b]) {
      const k = circuitHoleKey(end);
      if (covered.has(k)) bodyViolations.push(`wire ${w.id} at ${k} pokes through ${covered.get(k)}`);
    }
  }
  for (const p of doc.parts) {
    for (const pin of p.pins) {
      const k = circuitHoleKey(pin);
      if (covered.has(k) && covered.get(k) !== p.id) {
        bodyViolations.push(`part ${p.id} at ${k} pokes through ${covered.get(k)}`);
      }
    }
  }
  if (bodyViolations.length > 0) {
    throw new Error(`${label}: 3D coveredHoles violations:\n${bodyViolations.join('\n')}`);
  }
};

const root = resolve(import.meta.dirname, '..');

// ---- Build 3-board perfboard layouts ----
const perfTargets: { inFile: string; outFile: string; boards: string[]; title: string }[] = [
  {
    inFile: 'circuits/clocker/clocker-perfboard-card-a.netlist.yaml',
    outFile: 'circuits/clocker/clocker-perfboard-card-a.yaml',
    boards: ['card-a'],
    title: 'clocker-perfboard — card A (layout)',
  },
  {
    inFile: 'circuits/clocker/clocker-perfboard-card-b.netlist.yaml',
    outFile: 'circuits/clocker/clocker-perfboard-card-b.yaml',
    boards: ['card-b'],
    title: 'clocker-perfboard — card B (layout)',
  },
  {
    inFile: 'circuits/clocker/clocker-perfboard-iso.netlist.yaml',
    outFile: 'circuits/clocker/clocker-perfboard-iso.yaml',
    boards: ['board-iso'],
    title: 'clocker-perfboard — board ISO (layout)',
  },
  {
    inFile: 'circuits/clocker/clocker-perfboard.netlist.yaml',
    outFile: 'circuits/clocker/clocker-perfboard-desk.yaml',
    boards: ['card-a', 'card-b', 'board-iso'],
    title: 'clocker-perfboard (3 boards: A + B + ISO)',
  },
];

for (const target of perfTargets) {
  const doc = parseYaml(readFileSync(resolve(root, target.inFile), 'utf8')) as NetlistDoc;
  const spec: LayoutSpec = {
    profile: PERMA1609_PROFILE,
    boards: target.boards,
    isoBoards: new Set(['board-iso']),
    picoBoard: target.boards.includes('card-a') ? 'card-a' : undefined,
    picoColRange: [1, 20],
    rigidAnchors: PERF_RIGID,
    flexBoard: PERF_FLEX,
    boardRails: PERF_RAILS,
  };
  const { placement, wires } = solveDocument(doc, spec);
  const outDoc: NetlistDoc = { ...doc, name: target.title, placement, wires };
  const yamlText = stringifyYaml(outDoc, { lineWidth: 0 });
  auditEmittedYaml(yamlText, target.outFile, spec);
  writeFileSync(resolve(root, target.outFile), yamlText);
  console.log(
    `OK ${target.outFile} — ${Object.keys(placement).length} placed parts, ${wires.length} wires (audited clean)`,
  );
}

// ---- Build 2× bb830 full-breadboard bench prototype ----
{
  const combined = parseYaml(
    readFileSync(resolve(root, 'circuits/clocker/clocker-perfboard.netlist.yaml'), 'utf8'),
  ) as NetlistDoc;

  const parts = Object.fromEntries(
    Object.entries(combined.parts ?? {}).map(([ref, spec]) => {
      if (spec.offBoard !== undefined && ref in BB830_OFF_BOARD_POS) {
        return [ref, { ...spec, offBoard: BB830_OFF_BOARD_POS[ref] }];
      }
      return [ref, spec];
    }),
  );

  const bbDoc: NetlistDoc = {
    ...combined,
    name: 'clocker — full breadboard prototype (2× bb830)',
    meta: {
      project: 'clocker',
      board: 'bb830',
      desk: {
        boards: [
          { id: 'bb-mcu', type: 'bb830', x: 0, z: 0 },
          { id: 'bb-iso', type: 'bb830', x: 0, z: -80 },
        ],
      },
    },
    board: { kind: 'bb830' },
    parts,
  };

  const bbSpec: LayoutSpec = {
    profile: BB830_PROFILE,
    boards: ['bb-mcu', 'bb-iso'],
    isoBoards: new Set(['bb-iso']),
    picoBoard: 'bb-mcu',
    picoColRange: [1, 20],
    rigidAnchors: BB830_RIGID,
    flexBoard: BB830_FLEX,
    boardRails: BB830_RAILS,
  };

  const { placement, wires } = solveDocument(bbDoc, bbSpec);
  const outDoc: NetlistDoc = { ...bbDoc, placement, wires };
  const yamlText = stringifyYaml(outDoc, { lineWidth: 0 });
  const outFile = 'circuits/clocker/clocker-breadboard-2x830.yaml';
  auditEmittedYaml(yamlText, outFile, bbSpec);
  writeFileSync(resolve(root, outFile), yamlText);
  console.log(
    `OK ${outFile} — ${Object.keys(placement).length} placed parts, ${wires.length} wires (audited clean)`,
  );
}

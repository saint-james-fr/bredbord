import type { MainHole } from '../board/layout.js';
import type { CircuitDoc, HoleRef, PartDoc } from '../../circuit.js';
import { isJackTerminal } from '../../jack.js';
import { PARTS } from '../../parts.js';
import { bredbordNameToCompileHole } from '../emit/holes.js';
import {
  CERAMIC_DISC,
  LED_5MM,
  PICO_H,
  RESISTOR_QUARTER_WATT,
  SN74AHCT125N,
  dip,
} from '../layout/parts-catalog.js';
import {
  ROW_SEQUENCE,
  type FlexiblePart,
  type RigidPart,
  type RigidPlacement,
} from '../layout/parts-types.js';
import type { Circuit, Endpoint, FlexibleItem, OffBoardPart, WirePlacement } from '../layout/types.js';
import type { Hole } from '../board/layout.js';

const rigidDefForBredbord = (defId: string): RigidPart | null => {
  if (defId === 'pico-h') return PICO_H;
  if (defId === '74AHCT125') return SN74AHCT125N;
  const def = PARTS[defId];
  if (def?.kind !== 'dip') return null;
  const names: Record<number, string> = {};
  def.pinNames.forEach((name, i) => {
    names[i + 1] = name;
  });
  return dip(def.pins, names, def.id);
};

const flexDefForBredbord = (defId: string): FlexiblePart | null => {
  if (defId === 'resistor') return RESISTOR_QUARTER_WATT;
  if (defId.startsWith('cap')) return CERAMIC_DISC;
  if (defId.startsWith('led')) return LED_5MM;
  return null;
};

const mainHoleFromRef = (ref: HoleRef, boardId: string): MainHole | null => {
  if (ref.board !== boardId) return null;
  try {
    const h = bredbordNameToCompileHole(ref.hole);
    return h.kind === 'main' ? h : null;
  } catch {
    return null;
  }
};

const holeFromRef = (ref: HoleRef, boardId: string): Hole | null => {
  if (ref.board !== boardId) return null;
  try {
    return bredbordNameToCompileHole(ref.hole);
  } catch {
    return null;
  }
};

const endpointFromRef = (ref: HoleRef, doc: CircuitDoc, boardId: string): Endpoint | null => {
  const hole = holeFromRef(ref, boardId);
  if (hole) return hole;
  const part = doc.parts.find((p) => p.id === ref.board);
  if (part && PARTS[part.def]?.kind === 'jack' && isJackTerminal(ref.hole)) {
    return { kind: 'off-board', ref: `${ref.board}.${ref.hole}` };
  }
  return null;
};

const anchorFromPart = (part: PartDoc, rigid: RigidPart, boardId: string): MainHole | null => {
  const pin1 = rigid.pins.find((p) => p.id === '1');
  if (pin1 === undefined) return null;
  const hole = mainHoleFromRef(part.pins[0], boardId);
  if (hole === null) return null;
  const rowIdx = ROW_SEQUENCE.indexOf(hole.row) - pin1.drow;
  const anchorRow = ROW_SEQUENCE[rowIdx];
  if (anchorRow === undefined) return null;
  return { kind: 'main', col: hole.col - pin1.dcol, row: anchorRow };
};

/** Rebuild compile `Circuit` from a saved desk document (for pin trace / LVS UI). */
export const circuitFromDoc = (doc: CircuitDoc, mainBoardId = 'b1'): Circuit | null => {
  const main = doc.boards.find((b) => b.id === mainBoardId) ?? doc.boards.find((b) => b.type.startsWith('bb'));
  if (main === undefined) return null;
  const boardId = main.id;

  const rigid: RigidPlacement[] = [];
  const flexible: FlexibleItem[] = [];
  const offBoard: OffBoardPart[] = [];

  for (const part of doc.parts) {
    const def = PARTS[part.def];
    if (!def) continue;
    const rigidDef = rigidDefForBredbord(part.def);
    if (rigidDef) {
      const anchor = anchorFromPart(part, rigidDef, boardId);
      if (anchor) rigid.push({ ref: part.id, def: rigidDef, anchor });
      continue;
    }
    const flexDef = flexDefForBredbord(part.def);
    if (flexDef && part.pins.length === 2) {
      const a = holeFromRef(part.pins[0], boardId);
      const b = holeFromRef(part.pins[1], boardId);
      if (a && b) {
        const render =
          flexDef.type === 'resistor-axial'
            ? ({ kind: 'resistor', ohms: part.value ?? 470 } as const)
            : flexDef.type === 'cap-ceramic'
              ? ({ kind: 'cap', value: '100nF' } as const)
              : ({ kind: 'led', color: 0x00ff00 } as const);
        flexible.push({ ref: part.id, def: flexDef, at: [a, b] as const, render });
      }
      continue;
    }
    if (def.kind === 'jack' && part.x !== undefined && part.z !== undefined) {
      offBoard.push({
        ref: part.id,
        type: 'jack-3.5mm',
        at: { x: part.x, y: 0, z: part.z },
        terminals: ['tip', 'sleeve'],
      });
    }
  }

  const wires: WirePlacement[] = [];
  for (const w of doc.wires) {
    const from = endpointFromRef(w.a, doc, boardId);
    const to = endpointFromRef(w.b, doc, boardId);
    if (from === null || to === null) continue;
    wires.push({ from, to, role: 'signal' });
  }

  if (rigid.length === 0 && flexible.length === 0 && offBoard.length === 0) return null;

  const meta = doc.compileMeta;
  const nets = (meta?.declaredNets ?? []).map((n) => ({ name: n.name, pins: [...n.pins] }));
  const unconnected = meta?.unconnected ? [...meta.unconnected] : [];

  return {
    name: doc.name ?? 'desk',
    source: meta?.source,
    rigid,
    flexible,
    offBoard,
    wires,
    nets,
    unconnected,
  };
};
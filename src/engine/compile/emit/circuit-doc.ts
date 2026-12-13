import {
  allocId,
  createDoc,
  type CircuitDoc,
  type CompileMeta,
  type PartDoc,
  type WireDoc,
  type WireColor,
} from '../../circuit.js';
import type { BoardOptions } from '../board/layout.js';
import { nameExtractedNets, runLvs } from '../lvs/lvs.js';
import { withWireRoles } from '../layout/colorise.js';
import { roleToBredbordColor } from '../layout/net-colors.js';
import type { WireRole } from '../layout/wire-roles.js';
import { pinHole } from '../layout/parts-types.js';
import { isHole, type Circuit, type Endpoint } from '../layout/types.js';
import { bredbordDefForYamlType } from '../catalog/registry.js';
import { compileHoleToRef } from './holes.js';
import { parseOhms } from '../intent/values.js';
import type { NetlistDoc } from '../intent/parse-doc.js';

const wireColor = (role: WireRole): WireColor =>
  roleToBredbordColor(role) as WireColor;

const endpointRef = (
  endpoint: Endpoint,
  mainBoardId: string,
  offJackRefs: ReadonlySet<string>,
): { board: string; hole: string } | null => {
  if (isHole(endpoint)) return compileHoleToRef(endpoint, mainBoardId);
  const terminal = endpoint.ref;
  const partId = terminal.split('.')[0] ?? '';
  if (!offJackRefs.has(partId)) return null;
  const pin = terminal.includes('.') ? terminal.split('.').pop()! : 'tip';
  if (pin !== 'tip' && pin !== 'sleeve') return null;
  return { board: partId, hole: pin };
};

const partValue = (ref: string, doc: NetlistDoc): number | undefined => {
  const spec = doc.parts?.[ref];
  if (spec?.type === 'resistor' && spec.value !== undefined) {
    return typeof spec.value === 'number' ? spec.value : parseOhms(String(spec.value));
  }
  if (spec?.type === 'cap-ceramic' && spec.value !== undefined) {
    const text = String(spec.value).trim();
    const match = /^(\d+(?:\.\d+)?)\s*nF$/i.exec(text);
    if (match) return Number(match[1]) * 1e-9;
    const matchU = /^(\d+(?:\.\d+)?)\s*µF$/i.exec(text) || /^(\d+(?:\.\d+)?)\s*uF$/i.exec(text);
    if (matchU) return Number(matchU[1]) * 1e-6;
    if (text.endsWith('nF')) return Number(text.replace(/nF/i, '')) * 1e-9;
    return 100e-9;
  }
  return undefined;
};

export type EmitResult = {
  doc: CircuitDoc;
  layout: Circuit;
  lvs: ReturnType<typeof runLvs>;
};

export const emitCircuitDoc = (
  circuit: Circuit,
  doc: NetlistDoc,
  mainBoardId = 'b1',
): EmitResult => {
  const boardOpts: BoardOptions =
    doc.board?.splitRails === true ? { splitRails: true } : {};
  const lvsPreview = runLvs(circuit, boardOpts);
  const netNames = nameExtractedNets(circuit, lvsPreview.extraction);
  const coloured = withWireRoles(circuit, lvsPreview.extraction, netNames);

  const base = createDoc();
  const out: CircuitDoc = {
    ...base,
    name: circuit.name,
    boards: [...base.boards],
    parts: [],
    wires: [],
  };

  const offJackRefs = new Set(circuit.offBoard.map((p) => p.ref));

  for (const placement of coloured.rigid) {
    const spec = doc.parts?.[placement.ref];
    const defId = bredbordDefForYamlType(spec?.type ?? 'dip', spec?.part, { color: spec?.color });
    const pins = placement.def.pins.map((pin) =>
      compileHoleToRef(pinHole(placement, pin.id), mainBoardId),
    );
    const part: PartDoc = { id: placement.ref, def: defId, pins };
    out.parts.push(part);
  }

  for (const flex of coloured.flexible) {
    const spec = doc.parts?.[flex.ref];
    const defId = bredbordDefForYamlType(spec?.type ?? 'resistor', spec?.part, { color: spec?.color });
    const pins = flex.at.map((hole) => compileHoleToRef(hole, mainBoardId));
    const part: PartDoc = {
      id: flex.ref,
      def: defId,
      pins,
      value: partValue(flex.ref, doc),
    };
    out.parts.push(part);
  }

  for (const off of circuit.offBoard) {
    const pins: PartDoc['pins'] = off.terminals.map((t) => ({
      board: off.ref,
      hole: t,
    }));
    out.parts.push({
      id: off.ref,
      def: 'jack-3.5mm',
      pins,
      x: off.at.x,
      z: off.at.z,
    });
  }

  for (const wire of coloured.wires) {
    const a = endpointRef(wire.from, mainBoardId, offJackRefs);
    const b = endpointRef(wire.to, mainBoardId, offJackRefs);
    if (a === null || b === null) continue;
    const w: WireDoc = {
      id: allocId(out, 'w'),
      a,
      b,
      color: wireColor(wire.role),
    };
    out.wires.push(w);
  }

  const declaredNets = Object.entries(doc.nets ?? {}).map(([name, pins]) => ({
    name,
    pins: [...pins],
  }));
  const compileMeta: CompileMeta = {
    ...(doc.source === undefined ? {} : { source: doc.source }),
    declaredNets,
    ...(doc.unconnected === undefined ? {} : { unconnected: [...doc.unconnected] }),
    ...(doc.board?.splitRails === true ? { splitRails: true } : {}),
  };
  out.compileMeta = compileMeta;

  return { doc: out, layout: coloured, lvs: lvsPreview };
};
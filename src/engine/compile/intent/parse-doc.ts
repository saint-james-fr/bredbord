import { parse as parseYaml } from "yaml";
import type { DeclaredNet } from "../layout/types.js";
import type { BoardOptions } from "../board/layout.js";
import { parsePinRef } from "./hole-ref.js";
import { NetlistError } from "./errors.js";
import {
  FLEXIBLE_TYPES,
  RIGID_TYPES,
  flexibleDef,
  offBoardFromSpec,
  rigidDef,
  type PartSpec,
} from "./parts-from-spec.js";
import type { Netlist } from "../solve/netlist.js";
import { solveNetlist } from "../solve/index.js";

const fail: (message: string) => never = (message) => {
  throw new NetlistError(message);
};

export type NetlistDoc = {
  name?: string;
  source?: string;
  meta?: {
    project?: string;
    board?: string;
    desk?: { boards: { id: string; type: string; x: number; z: number }[] };
  };
  board?: { splitRails?: boolean };
  parts?: Record<string, PartSpec>;
  nets?: Record<string, string[]>;
  unconnected?: string[];
  placement?: Record<string, string | [string, string]>;
  wires?: [string, string][];
};

export const docToNetlist = (doc: NetlistDoc): Netlist => {
  const parts = doc.parts ?? fail("Il manque la section « parts: »");
  const board: BoardOptions = { ...(doc.board?.splitRails === true ? { splitRails: true } : {}) };

  const rigid: Netlist["rigid"][number][] = [];
  const flexible: Netlist["flexible"][number][] = [];
  const offBoard: Netlist["offBoard"][number][] = [];

  for (const [ref, spec] of Object.entries(parts)) {
    if (spec.offBoard !== undefined) {
      offBoard.push(offBoardFromSpec(ref, spec));
      continue;
    }
    if (RIGID_TYPES.has(spec.type)) {
      rigid.push({ ref, def: rigidDef(ref, spec) });
      continue;
    }
    if (FLEXIBLE_TYPES.has(spec.type)) {
      const { def, render } = flexibleDef(ref, spec);
      flexible.push({ ref, def, render });
      continue;
    }
    fail(`${ref} : type inconnu « ${spec.type} »`);
  }

  const nets: DeclaredNet[] = Object.entries(doc.nets ?? {}).map(([name, pins]) => ({
    name,
    pins,
  }));

  const pinsOfPart = new Map<string, string[]>([
    ...rigid.map((p) => [p.ref, p.def.pins.map((pin) => `${p.ref}.${pin.id}`)] as const),
    ...flexible.map((i) => [i.ref, i.def.leads.map((lead) => `${i.ref}.${lead}`)] as const),
    ...offBoard.map((p) => [p.ref, p.terminals.map((t) => `${p.ref}.${t}`)] as const),
  ]);

  const declared = new Set(nets.flatMap((net) => net.pins));
  const knownPins = new Set([...pinsOfPart.values()].flat());
  for (const net of nets) {
    for (const pin of net.pins) {
      if (knownPins.has(pin)) continue;
      const { part } = parsePinRef(pin);
      fail(
        pinsOfPart.has(part)
          ? `net ${net.name} : la pièce ${part} n'a pas de patte « ${pin.slice(part.length + 1)} »`
          : `net ${net.name} : aucune pièce nommée ${part}`,
      );
    }
  }

  const unconnected = (doc.unconnected ?? []).flatMap((entry) => {
    if (!entry.endsWith(".*")) return [entry];
    const ref = entry.slice(0, -2);
    const pins = pinsOfPart.get(ref) ?? fail(`« ${entry} » : aucune pièce nommée ${ref}`);
    return pins.filter((pin) => !declared.has(pin));
  });

  return {
    name: doc.name ?? "sans titre",
    ...(doc.source === undefined ? {} : { source: doc.source }),
    board,
    rigid,
    flexible,
    offBoard,
    nets,
    unconnected,
  };
};

export const isNetlistOnly = (doc: NetlistDoc): boolean =>
  (doc.placement === undefined || Object.keys(doc.placement).length === 0) &&
  (doc.wires === undefined || doc.wires.length === 0);

export const parseNetlistYaml = (text: string): Netlist => {
  const doc: NetlistDoc = parseYaml(text) ?? fail("Fichier vide ou illisible");
  if (typeof doc !== "object") fail("Le fichier ne décrit pas un montage");
  return docToNetlist(doc);
};

export const circuitFromNetlistYaml = (text: string) => solveNetlist(parseNetlistYaml(text));
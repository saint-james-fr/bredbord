import { parse as parseYaml } from "yaml";
import type { Hole } from "../board/layout.js";
import type {
  Circuit,
  Endpoint,
  FlexibleItem,
  OffBoardPart,
  WirePlacement,
} from "../layout/types.js";
import { resolveClearance } from "../lvs/resolve-clearance.js";
import { solveNetlist } from "../solve/index.js";
import { NetlistError } from "./errors.js";
import { parseHole } from "./hole-ref.js";
import {
  docToNetlist,
  isNetlistOnly,
  type NetlistDoc,
} from "./parse-doc.js";
import {
  FLEXIBLE_TYPES,
  RIGID_TYPES,
  flexibleDef,
  rigidDef,
} from "./parts-from-spec.js";
import type { RigidPlacement } from "../layout/parts-types.js";
export { NetlistError } from "./errors.js";
export { parseOhms } from "./values.js";

const fail: (message: string) => never = (message) => {
  throw new NetlistError(message);
};

const holeOf = (ref: string, text: string): Hole => {
  try {
    return parseHole(text);
  } catch (error) {
    return fail(`${ref} : ${(error as Error).message}`);
  }
};

const circuitFromDoc = (doc: NetlistDoc): Circuit => {
  if (isNetlistOnly(doc)) {
    return solveNetlist(docToNetlist(doc));
  }

  const parts = doc.parts ?? fail("Il manque la section « parts: »");
  const placement = doc.placement ?? {};

  const rigid: RigidPlacement[] = [];
  const flexible: FlexibleItem[] = [];
  const offBoard: OffBoardPart[] = [];

  for (const [ref, spec] of Object.entries(parts)) {
    if (spec.offBoard !== undefined) {
      offBoard.push({
        ref,
        type: spec.type,
        at: spec.offBoard,
        terminals: spec.terminals ?? fail(`${ref} : une pièce hors planche demande « terminals: »`),
      });
      continue;
    }

    const where = placement[ref];
    if (where === undefined) {
      fail(`${ref} : aucun placement — omettez « placement » entièrement pour le calcul automatique`);
    }

    if (RIGID_TYPES.has(spec.type)) {
      if (typeof where !== "string") fail(`${ref} : un boîtier rigide se place par une ancre, ex. « 30f »`);
      const anchor = holeOf(ref, where);
      if (anchor.kind !== "main") fail(`${ref} : l'ancre doit être dans la zone principale, pas sur un rail`);
      rigid.push({ ref, def: rigidDef(ref, spec), anchor });
      continue;
    }

    if (FLEXIBLE_TYPES.has(spec.type)) {
      if (!Array.isArray(where) || where.length !== 2) {
        fail(`${ref} : un composant souple se place par ses deux trous, ex. « [31j, bottom-27] »`);
      }
      const [first, second] = where;
      if (first === undefined || second === undefined) fail(`${ref} : il faut exactement deux trous`);
      const { def, render } = flexibleDef(ref, spec);
      flexible.push({ ref, def, at: [holeOf(ref, first), holeOf(ref, second)], render });
      continue;
    }

    fail(`${ref} : type inconnu « ${spec.type} »`);
  }

  const offBoardTerminals = new Set(
    offBoard.flatMap((part) => part.terminals.map((t) => `${part.ref}.${t}`)),
  );
  const endpointOf = (label: string, text: string): Endpoint =>
    offBoardTerminals.has(text) ? { kind: "off-board", ref: text } : holeOf(label, text);

  const wires: WirePlacement[] = (doc.wires ?? []).map(([from, to], i) => {
    const label = `fil #${i + 1}`;
    if (from === undefined || to === undefined) fail(`${label} : il faut deux extrémités`);
    return { from: endpointOf(label, from), to: endpointOf(label, to), role: "signal" };
  });

  const netlist = docToNetlist(doc);
  const base: Circuit = {
    name: netlist.name,
    ...(netlist.source === undefined ? {} : { source: netlist.source }),
    rigid,
    flexible,
    offBoard,
    wires,
    nets: [...netlist.nets],
    unconnected: [...netlist.unconnected],
  };

  const { circuit, fixes } = resolveClearance(base);
  return fixes.length === 0 ? circuit : { ...circuit, autoFixes: fixes };
};

export const loadNetlist = (text: string): Circuit => {
  const doc: NetlistDoc = parseYaml(text) ?? fail("Fichier vide ou illisible");
  if (typeof doc !== "object") fail("Le fichier ne décrit pas un montage");
  return circuitFromDoc(doc);
};
import type { BoardOptions } from "../board/layout.js";
import type { Circuit } from "../layout/types.js";
import { extractNets, type Extraction } from "./extract.js";
import type { Finding } from "./placement.js";

/**
 * Confronte les nets déclarés à ceux extraits de la géométrie. C'est le LVS de
 * la conception de circuits intégrés, appliqué à une breadboard : on ne
 * demande pas au placeur s'il a bien travaillé, on relit son ouvrage.
 */

const allPins = (circuit: Circuit): string[] => [
  ...circuit.rigid.flatMap((p) => p.def.pins.map((pin) => `${p.ref}.${pin.id}`)),
  ...circuit.flexible.flatMap((i) => i.def.leads.map((lead) => `${i.ref}.${lead}`)),
  ...circuit.offBoard.flatMap((p) => p.terminals.map((t) => `${p.ref}.${t}`)),
];

const list = (items: readonly string[]): string => items.join(", ");

export type LvsResult = { findings: Finding[]; extraction: Extraction };

/**
 * Nomme chaque nœud extrait d'après les nets déclarés qui y aboutissent. Un
 * nœud qui en porte plusieurs est un court-circuit : on les nomme tous, c'est
 * cette collision qu'il faut voir.
 */
export const nameExtractedNets = (
  circuit: Circuit,
  extraction: Extraction,
): Map<string, string> => {
  const declaredOf = new Map<string, string>();
  for (const net of circuit.nets) {
    for (const pin of net.pins) declaredOf.set(pin, net.name);
  }
  const names = new Map<string, string>();
  for (const net of extraction.nets) {
    const found = [
      ...new Set(net.pins.map((pin) => declaredOf.get(pin)).filter((n): n is string => n !== undefined)),
    ].sort();
    if (found.length > 0) names.set(net.id, found.join("/"));
  }
  return names;
};

export const runLvs = (circuit: Circuit, options: BoardOptions = {}): LvsResult => {
  const extraction = extractNets(circuit, options);
  const findings: Finding[] = [];

  const known = new Set(allPins(circuit));
  const declaredOf = new Map<string, string>();

  for (const net of circuit.nets) {
    for (const pin of net.pins) {
      if (!known.has(pin)) {
        findings.push({
          severity: "error",
          code: "patte-inconnue",
          ref: pin,
          message: `net ${net.name} : aucun composant du montage n'a cette patte`,
        });
        continue;
      }
      const already = declaredOf.get(pin);
      if (already !== undefined && already !== net.name) {
        findings.push({
          severity: "error",
          code: "patte-en-double",
          ref: pin,
          message: `déclarée à la fois dans ${already} et dans ${net.name}`,
        });
      }
      declaredOf.set(pin, net.name);
    }
  }

  for (const pin of extraction.unplaced) {
    findings.push({
      severity: "error",
      code: "patte-non-posée",
      ref: pin,
      message: "déclarée par le boîtier mais posée dans aucun trou",
    });
  }

  for (const net of circuit.nets) {
    const placed = net.pins.filter((pin) => known.has(pin));
    const groups = new Map<string, string[]>();
    for (const pin of placed) {
      const id = extraction.netOfPin.get(pin);
      if (id === undefined) continue;
      groups.set(id, [...(groups.get(id) ?? []), pin]);
    }
    if (groups.size > 1) {
      const islands = [...groups.values()].map((pins) => `{${list(pins)}}`);
      findings.push({
        severity: "error",
        code: "net-coupé",
        ref: net.name,
        message: `${groups.size} îlots non reliés entre eux : ${islands.join(" · ")}`,
      });
    }
  }

  for (const net of extraction.nets) {
    const names = new Set(
      net.pins.map((pin) => declaredOf.get(pin)).filter((name): name is string => name !== undefined),
    );
    if (names.size > 1) {
      findings.push({
        severity: "error",
        code: "court-circuit",
        ref: [...names].sort().join(" ↔ "),
        message: `ces nets partagent le même nœud (${list(net.nodes.slice(0, 6))}${net.nodes.length > 6 ? "…" : ""})`,
      });
    }
  }

  const declaredNc = new Set(circuit.unconnected);
  for (const pin of known) {
    const id = extraction.netOfPin.get(pin);
    const neighbours =
      id === undefined ? [] : (extraction.nets.find((n) => n.id === id)?.pins ?? []).filter((p) => p !== pin);

    if (declaredNc.has(pin)) {
      if (neighbours.length > 0) {
        findings.push({
          severity: "error",
          code: "nc-relié",
          ref: pin,
          message: `déclarée non connectée mais reliée à ${list(neighbours)}`,
        });
      }
      continue;
    }

    if (declaredOf.has(pin)) continue;

    findings.push({
      severity: neighbours.length > 0 ? "error" : "warning",
      code: neighbours.length > 0 ? "patte-non-déclarée" : "patte-flottante",
      ref: pin,
      message:
        neighbours.length > 0
          ? `reliée à ${list(neighbours)} sans figurer dans aucun net`
          : "ne figure dans aucun net et n'est pas déclarée dans « unconnected »",
    });
  }

  return { findings, extraction };
};

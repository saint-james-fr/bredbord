import { formatHole, nodeId, railNear, type BoardOptions, type MainHole } from "../board/layout.js";
import { extractNets } from "../lvs/extract.js";
import type { Circuit, Endpoint, WirePlacement } from "../layout/types.js";
import { isHole } from "../layout/types.js";
import { parseHole, parsePinRef } from "../intent/hole-ref.js";
import { pinHole } from "../layout/parts-types.js";
import { dupontLanding } from "./landing.js";

const isGndFamily = (name: string): boolean => /^(GND|VSS|AGND)/i.test(name);
const isPowerFamily = (name: string): boolean => /^(VBUS|VCC|\+5V|VSYS|3V3)/i.test(name);

const RAIL_BRIDGES: readonly [string, string][] = [
  ["top+50", "bottom+50"],
  ["top-46", "bottom-46"],
];

const pinEndpoint = (circuit: Circuit, pinRef: string): Endpoint | null => {
  const { part, pin } = parsePinRef(pinRef);
  const rigid = circuit.rigid.find((p) => p.ref === part);
  if (rigid !== undefined) {
    return pinHole(rigid, pin);
  }
  const flex = circuit.flexible.find((p) => p.ref === part);
  if (flex !== undefined) {
    const index = flex.def.leads.indexOf(pin as (typeof flex.def.leads)[number]);
    if (index >= 0) return flex.at[index]!;
  }
  if (circuit.offBoard.some((p) => p.ref === part)) {
    return { kind: "off-board", ref: pinRef };
  }
  return null;
};

const mainOf = (endpoint: Endpoint): MainHole | null =>
  isHole(endpoint) && endpoint.kind === "main" ? endpoint : null;

const wireBetween = (from: Endpoint, to: Endpoint): WirePlacement => ({
  from,
  to,
  role: "signal",
});

const strapRails = (): WirePlacement[] =>
  RAIL_BRIDGES.map(([from, to]) => wireBetween(parseHole(from), parseHole(to)));

const wireLandings = (wires: WirePlacement[]): Set<string> => {
  const taken = new Set<string>();
  for (const wire of wires) {
    const main = mainOf(wire.from);
    if (main !== null) taken.add(formatHole(main));
    const toMain = mainOf(wire.to);
    if (toMain !== null) taken.add(formatHole(toMain));
  }
  return taken;
};

const dedupeWires = (wires: WirePlacement[]): WirePlacement[] => {
  const seen = new Set<string>();
  const out: WirePlacement[] = [];
  for (const wire of wires) {
    const a = isHole(wire.from) ? JSON.stringify(wire.from) : wire.from.ref;
    const b = isHole(wire.to) ? JSON.stringify(wire.to) : wire.to.ref;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(wire);
  }
  return out;
};

const groupsOfNet = (
  circuit: Circuit,
  options: BoardOptions,
  netName: string,
): Map<string, string[]> => {
  const declared = circuit.nets.find((n) => n.name === netName);
  if (declared === undefined) return new Map();
  const { netOfPin } = extractNets(circuit, options);
  const groups = new Map<string, string[]>();
  for (const pin of declared.pins) {
    const id = netOfPin.get(pin);
    if (id === undefined) continue;
    groups.set(id, [...(groups.get(id) ?? []), pin]);
  }
  return groups;
};

/** Relie deux îlots d'un net par un fil Dupont (trous d'atterrissage, pas les pattes). */
const pickBridgePin = (circuit: Circuit, pins: readonly string[]): string | null => {
  for (const pin of pins) {
    const ep = pinEndpoint(circuit, pin);
    if (ep !== null && mainOf(ep) !== null) return pin;
  }
  return pins[0] ?? null;
};

const bridgeGroups = (
  circuit: Circuit,
  options: BoardOptions,
  netName: string,
  wires: WirePlacement[],
  taken: Set<string>,
): WirePlacement[] => {
  const groups = groupsOfNet({ ...circuit, wires }, options, netName);
  const ids = [...groups.keys()];
  if (ids.length <= 1) return wires;

  const pinA = pickBridgePin(circuit, groups.get(ids[0]!)!);
  const pinB = pickBridgePin(circuit, groups.get(ids[1]!)!);
  if (pinA === null || pinB === null) return wires;
  const endA = pinEndpoint(circuit, pinA);
  const endB = pinEndpoint(circuit, pinB);
  if (endA === null || endB === null) return wires;

  const from = mainOf(endA) === null ? endA : dupontLanding(mainOf(endA)!, taken);
  const to = mainOf(endB) === null ? endB : dupontLanding(mainOf(endB)!, taken);
  const fromMain = mainOf(from);
  const toMain = mainOf(to);
  if (
    fromMain !== null &&
    toMain !== null &&
    formatHole(fromMain) === formatHole(toMain)
  ) {
    return wires;
  }
  if (fromMain !== null) taken.add(formatHole(fromMain));
  if (toMain !== null) taken.add(formatHole(toMain));
  return [...wires, wireBetween(from, to)];
};

const mergeNet = (
  circuit: Circuit,
  options: BoardOptions,
  netName: string,
  wires: WirePlacement[],
  taken: Set<string>,
): WirePlacement[] => {
  let current = wires;
  for (let guard = 0; guard < 24; guard++) {
    const groups = groupsOfNet({ ...circuit, wires: current }, options, netName);
    if (groups.size <= 1) return current;
    current = bridgeGroups(circuit, options, netName, current, taken);
  }
  return current;
};

const powerToRails = (
  circuit: Circuit,
  options: BoardOptions,
  netName: string,
  wires: WirePlacement[],
  taken: Set<string>,
): WirePlacement[] => {
  const declared = circuit.nets.find((n) => n.name === netName);
  if (declared === undefined) return wires;

  let current = wires;
  const plus = isPowerFamily(netName);

  for (const pin of declared.pins) {
    const endpoint = pinEndpoint(circuit, pin);
    const main = endpoint === null ? null : mainOf(endpoint);
    if (main === null) continue;
    if (endpoint === null || !isHole(endpoint) || endpoint.kind === "rail") continue;
    const landing = dupontLanding(main, taken);
    const rail = plus ? railNear("top", "+", main.col) : railNear("bottom", "-", main.col);
    if (nodeId(landing, options) === nodeId(rail, options)) continue;

    const candidate = wireBetween(landing, rail);
    const key = JSON.stringify(candidate);
    if (current.some((w) => JSON.stringify(w) === key)) continue;
    taken.add(formatHole(landing));
    current = [...current, candidate];
  }
  return current;
};

/** Pattes hors planche : un fil depuis la masse / l'alim déjà posée sur les rails. */
const wireOffBoard = (
  circuit: Circuit,
  options: BoardOptions,
  wires: WirePlacement[],
  taken: Set<string>,
): WirePlacement[] => {
  let current = wires;
  for (const net of circuit.nets) {
    const offPins = net.pins.filter((pin) => pinEndpoint(circuit, pin)?.kind === "off-board");
    if (offPins.length === 0) continue;
    const { netOfPin } = extractNets({ ...circuit, wires: current }, options);
    for (const off of offPins) {
      if (netOfPin.get(off) === undefined) continue;
      const group = netOfPin.get(off)!;
      const anchor = net.pins.find((pin) => {
        if (pin === off) return false;
        const ep = pinEndpoint(circuit, pin);
        const main = ep === null ? null : mainOf(ep);
        if (main === null) return false;
        return netOfPin.get(pin) === group;
      });
      if (anchor !== undefined) continue;

      const onBoard = net.pins.find((pin) => {
        const ep = pinEndpoint(circuit, pin);
        return ep !== null && mainOf(ep) !== null && netOfPin.get(pin) !== group;
      });
      if (onBoard === undefined) continue;
      const fromEp = pinEndpoint(circuit, onBoard)!;
      const fromMain = mainOf(fromEp)!;
      const from = dupontLanding(fromMain, taken);
      const to = pinEndpoint(circuit, off)!;
      taken.add(formatHole(fromMain));
      current = [...current, wireBetween(from, to)];
    }
  }
  return current;
};

const reservePartHoles = (circuit: Circuit, taken: Set<string>): void => {
  for (const placement of circuit.rigid) {
    for (const pin of placement.def.pins) {
      taken.add(formatHole(pinHole(placement, pin.id)));
    }
  }
  for (const item of circuit.flexible) {
    for (const hole of item.at) {
      if (isHole(hole)) taken.add(formatHole(hole));
    }
  }
};

export const routeWires = (circuit: Circuit, options: BoardOptions = {}): WirePlacement[] => {
  let wires = strapRails();
  const taken = wireLandings(wires);
  reservePartHoles(circuit, taken);

  for (const net of circuit.nets) {
    if (isPowerFamily(net.name) || isGndFamily(net.name)) {
      wires = powerToRails(circuit, options, net.name, wires, taken);
    } else {
      wires = mergeNet(circuit, options, net.name, wires, taken);
    }
  }

  wires = wireOffBoard(circuit, options, wires, taken);

  for (const net of circuit.nets) {
    if (!isGndFamily(net.name) && !isPowerFamily(net.name)) continue;
    wires = mergeNet(circuit, options, net.name, wires, taken);
  }

  return dedupeWires(wires);
};
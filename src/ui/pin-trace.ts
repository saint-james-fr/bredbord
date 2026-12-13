import { formatHole, mainHolesOfNode, nodeId } from '../engine/compile/board/layout.js';
import type { BoardOptions } from '../engine/compile/board/layout.js';
import { displayHoleLabel, HOLE_UNPLACED, isOffBoardLabel } from '../engine/compile/analyze/hole-labels.js';
import { holeLabelForPinKey } from '../engine/compile/analyze/pin-keys.js';
import type { DeskTrace } from '../engine/compile/analyze/desk-trace.js';
import {
  pathBetweenPins,
  pathToWireFarEnd,
  type NetPath,
} from '../engine/compile/analyze/net-path.js';
import { roleForNet } from '../engine/compile/layout/net-colors.js';
import { isHole, type Circuit } from '../engine/compile/layout/types.js';
import { parseHole } from '../engine/compile/intent/hole-ref.js';
import type { Extraction } from '../engine/compile/lvs/extract.js';
import { el, setText } from './dom';
import { WIRE_CSS } from './px';

const netHex = (netName: string): string => {
  const role = roleForNet(netName.split('/')[0]);
  const color =
    role === 'vcc'
      ? 'red'
      : role === 'gnd'
        ? 'black'
        : role === 'clock'
          ? 'orange'
          : role === 'data'
            ? 'blue'
            : role === 'signal'
              ? 'yellow'
              : 'green';
  return WIRE_CSS[color];
};

const labelOfEndpoint = (endpoint: Circuit['wires'][0]['from']): string =>
  isHole(endpoint) ? formatHole(endpoint) : endpoint.ref;

export type PinTraceView = {
  pinKey: string;
  hole: string;
  net: string;
  color: string;
};

export const pinTraceView = (
  pinKey: string,
  desk: DeskTrace,
): PinTraceView | null => {
  const { circuit, extraction, netNames } = desk;
  const netId = extraction.netOfPin.get(pinKey);
  const hole = holeLabelForPinKey(circuit, pinKey);
  if (netId === undefined) {
    return { pinKey, hole, net: '—', color: WIRE_CSS.white };
  }
  const net = netNames.get(netId) ?? netId;
  return { pinKey, hole, net, color: netHex(net) };
};

const holesOfStrip = (strip: string): string[] => {
  const main = /^(\d+)(u|l)$/.exec(strip);
  if (main !== null) return mainHolesOfNode(Number(main[1]), main[2] as 'u' | 'l').map(formatHole);
  return [];
};

const stripFromHole = (hole: string, boardOpts: BoardOptions): string | null => {
  if (hole === '—' || isOffBoardLabel(hole) || hole === HOLE_UNPLACED) return null;
  try {
    return nodeId(parseHole(hole), boardOpts);
  } catch {
    return null;
  }
};

const peersOnNet = (
  pinKey: string,
  circuit: Circuit,
  extraction: Extraction,
): { pin: string; hole: string }[] => {
  const netId = extraction.netOfPin.get(pinKey);
  if (netId === undefined) return [];
  const net = extraction.nets.find((n) => n.id === netId);
  return (net?.pins ?? [])
    .filter((p) => p !== pinKey)
    .map((pin) => ({ pin, hole: holeLabelForPinKey(circuit, pin) }));
};

export const localWiresForPin = (
  circuit: Circuit,
  boardOpts: BoardOptions,
  pinKey: string,
  holeLabel: string,
): { from: string; to: string }[] => {
  if (isOffBoardLabel(holeLabel)) {
    return circuit.wires
      .filter((w) => {
        const from = labelOfEndpoint(w.from);
        const to = labelOfEndpoint(w.to);
        return from === pinKey || to === pinKey;
      })
      .map((w) => ({ from: labelOfEndpoint(w.from), to: labelOfEndpoint(w.to) }));
  }
  const strip = stripFromHole(holeLabel, boardOpts);
  if (strip === null) return [];
  return circuit.wires
    .filter((w) => {
      const a = stripFromHole(labelOfEndpoint(w.from), boardOpts);
      const b = stripFromHole(labelOfEndpoint(w.to), boardOpts);
      return a === strip || b === strip;
    })
    .map((w) => ({ from: labelOfEndpoint(w.from), to: labelOfEndpoint(w.to) }));
};

export type PinTraceActions = {
  followPath: (path: NetPath, destPinKeys: readonly string[]) => void;
  clearPath: () => void;
  /** Destination pin when a path is lit on the desk. */
  pathDestPinKey: string | null;
};

const pathSteps = (path: NetPath): string[] =>
  path.wires.map((w) => `${displayHoleLabel(w.from)} → ${displayHoleLabel(w.to)}`);

export const renderPinTrace = (
  host: HTMLElement,
  desk: DeskTrace,
  pinKey: string,
  actions?: PinTraceActions,
): void => {
  host.replaceChildren();
  const view = pinTraceView(pinKey, desk);
  if (view === null) return;

  const root = el('div', 'pin-trace');
  root.style.setProperty('--net', view.color);

  const netId = desk.extraction.netOfPin.get(pinKey);
  const peers = netId !== undefined ? peersOnNet(pinKey, desk.circuit, desk.extraction) : [];

  const header = el('header', 'pin-trace-hd');
  const badge = el('span', view.net === '—' ? 'pin-trace-net pin-trace-net-empty' : 'pin-trace-net');
  setText(badge, view.net);
  header.append(badge);
  root.append(header);

  const here = el('p', 'pin-trace-here');
  here.append(document.createTextNode('Hole '), el('code', '', displayHoleLabel(view.hole)));
  root.append(here);

  if (netId === undefined || view.net === '—') {
    const empty = el('p', 'pin-trace-empty');
    setText(empty, 'Not on an extracted net (missing copper or wire).');
    root.append(empty);
    host.append(root);
    return;
  }

  if (actions?.pathDestPinKey) {
    const path = pathBetweenPins(desk, pinKey, actions.pathDestPinKey);
    if (path && path.wires.length > 0) {
      const sec = el('section', 'pin-trace-sec pin-trace-path-sec');
      const title = el('h4', 'pin-trace-title', `Path to ${actions.pathDestPinKey}`);
      sec.append(title);
      const ol = el('ol', 'pin-trace-path-steps');
      for (const step of pathSteps(path)) {
        const li = el('li', '', step);
        ol.append(li);
      }
      sec.append(ol);
      const clear = el('button', 'pin-trace-clear', 'Clear highlight');
      clear.type = 'button';
      clear.addEventListener('click', (ev) => {
        ev.stopPropagation();
        actions.clearPath();
      });
      sec.append(clear);
      root.append(sec);
    }
  }

  const selectedStrip = stripFromHole(view.hole, desk.boardOpts);
  if (selectedStrip !== null) {
    const holes = holesOfStrip(selectedStrip);
    if (holes.length > 0) {
      const sec = el('section', 'pin-trace-sec');
      sec.append(el('h4', 'pin-trace-title', 'Strip'));
      const row = el('div', 'pin-trace-strip');
      for (const h of holes) {
        const on = h === view.hole;
        const dot = el('span', `pin-trace-hole${on ? ' here' : ''}`);
        dot.title = displayHoleLabel(h);
        const letter = /[a-j]$/.exec(h)?.[0] ?? h;
        setText(dot, letter);
        row.append(dot);
      }
      sec.append(row);
      root.append(sec);
    }
  }

  const wires = localWiresForPin(desk.circuit, desk.boardOpts, pinKey, view.hole);
  if (wires.length > 0) {
    const sec = el('section', 'pin-trace-sec');
    sec.append(el('h4', 'pin-trace-title', 'Jumpers here (click to light path)'));
    const ul = el('ul', 'pin-trace-wires');
    for (const w of wires) {
      const li = el('li', 'pin-trace-wire pin-trace-click');
      li.style.setProperty('--wire', view.color);
      li.append(
        el('code', '', displayHoleLabel(w.from)),
        document.createTextNode(' → '),
        el('code', '', displayHoleLabel(w.to)),
      );
      if (actions) {
        li.tabIndex = 0;
        li.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const path = pathToWireFarEnd(desk, pinKey, w);
          actions.followPath(path, []);
        });
      }
      ul.append(li);
    }
    sec.append(ul);
    root.append(sec);
  }

  if (peers.length > 0) {
    const sec = el('section', 'pin-trace-sec');
    sec.append(el('h4', 'pin-trace-title', 'Other pins on net (click for path)'));
    const ul = el('ul', 'pin-trace-peers');
    for (const p of peers.sort((a, b) => a.pin.localeCompare(b.pin, undefined, { numeric: true }))) {
      const active = actions?.pathDestPinKey === p.pin;
      const li = el('li', `pin-trace-peer pin-trace-click${active ? ' active' : ''}`);
      li.append(el('strong', '', p.pin));
      li.append(document.createTextNode(' · '), el('code', '', displayHoleLabel(p.hole)));
      if (actions) {
        li.tabIndex = 0;
        li.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const path = pathBetweenPins(desk, pinKey, p.pin);
          if (path) actions.followPath(path, [p.pin]);
          else actions.followPath({ wires: [], nodes: [view.hole, p.hole] }, [p.pin]);
        });
      }
      ul.append(li);
    }
    sec.append(ul);
    root.append(sec);
  }

  host.append(root);
};
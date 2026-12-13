import { formatHole, mainHolesOfNode, nodeId } from '../engine/compile/board/layout.js';
import { holeLabelForPinKey } from '../engine/compile/analyze/pin-keys.js';
import type { DeskTrace } from '../engine/compile/analyze/desk-trace.js';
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

const stripFromHole = (hole: string, boardOpts: DeskTrace['boardOpts']): string | null => {
  if (hole === '—' || hole === 'non posée' || hole === 'hors planche') return null;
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

const wiresOnNet = (circuit: Circuit, extraction: Extraction, netId: string) =>
  circuit.wires
    .filter((wire) => {
      const a = extraction.netOfNode.get(labelOfEndpoint(wire.from));
      const b = extraction.netOfNode.get(labelOfEndpoint(wire.to));
      return a === netId && b === netId;
    })
    .map((w) => ({ from: labelOfEndpoint(w.from), to: labelOfEndpoint(w.to) }));

export const renderPinTrace = (host: HTMLElement, desk: DeskTrace, pinKey: string): void => {
  host.replaceChildren();
  const view = pinTraceView(pinKey, desk);
  if (view === null) return;

  const root = el('div', 'pin-trace');
  root.style.setProperty('--net', view.color);

  const header = el('header', 'pin-trace-hd');
  const badge = el('span', view.net === '—' ? 'pin-trace-net pin-trace-net-empty' : 'pin-trace-net');
  setText(badge, view.net);
  header.append(badge);
  const meta = el('span', 'pin-trace-meta');
  setText(meta, pinKey);
  header.append(meta);
  root.append(header);

  const here = el('p', 'pin-trace-here');
  here.append(document.createTextNode('Trou : '), el('code', '', view.hole));
  root.append(here);

  const netId = desk.extraction.netOfPin.get(pinKey);
  if (netId === undefined || view.net === '—') {
    const empty = el('p', 'pin-trace-empty');
    setText(empty, 'Patte non connectée à un net extrait (cuivre ou fil manquant).');
    root.append(empty);
    host.append(root);
    return;
  }

  const peers = peersOnNet(pinKey, desk.circuit, desk.extraction);
  if (peers.length > 0) {
    const sec = el('section', 'pin-trace-sec');
    sec.append(el('h4', 'pin-trace-title', 'Autres pattes du net'));
    const ul = el('ul', 'pin-trace-peers');
    for (const p of peers) {
      const li = el('li', '');
      li.append(el('strong', '', p.pin), document.createTextNode(' · '), el('code', '', p.hole));
      ul.append(li);
    }
    sec.append(ul);
    root.append(sec);
  }

  const wires = wiresOnNet(desk.circuit, desk.extraction, netId);
  if (wires.length > 0) {
    const sec = el('section', 'pin-trace-sec');
    sec.append(el('h4', 'pin-trace-title', 'Jumpers Dupont'));
    const ul = el('ul', 'pin-trace-wires');
    for (const w of wires) {
      const li = el('li', 'pin-trace-wire');
      li.style.setProperty('--wire', view.color);
      li.append(el('code', '', w.from), document.createTextNode(' → '), el('code', '', w.to));
      ul.append(li);
    }
    sec.append(ul);
    root.append(sec);
  }

  const selectedStrip = stripFromHole(view.hole, desk.boardOpts);
  if (selectedStrip !== null) {
    const holes = holesOfStrip(selectedStrip);
    if (holes.length > 0) {
      const sec = el('section', 'pin-trace-sec');
      sec.append(el('h4', 'pin-trace-title', 'Strip locale'));
      const row = el('div', 'pin-trace-strip');
      for (const h of holes) {
        const on = h === view.hole;
        const dot = el('span', `pin-trace-hole${on ? ' here' : ''}`);
        dot.title = h;
        const letter = /[a-j]$/.exec(h)?.[0] ?? h;
        setText(dot, letter);
        row.append(dot);
      }
      sec.append(row);
      root.append(sec);
    }
  }

  host.append(root);
};
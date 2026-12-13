// 3.5 mm panel jack: tip and sleeve terminals, like a bench supply's binding posts.

import type { Hole } from './breadboard';
import type { HoleSet } from './supply';

/** Terminal positions relative to the jack's centre on the desk (mm). Front faces +z. */
export const JACK_TERMINALS = {
  tip: { x: -2.54, y: 10, z: 6 },
  sleeve: { x: 2.54, y: 10, z: -4 },
} as const;
export type JackTerminalName = keyof typeof JACK_TERMINALS;

const terminal = (name: JackTerminalName, index: number): Hole => ({
  index,
  name,
  kind: 'rail',
  col: -1,
  row: -1,
  x: JACK_TERMINALS[name].x,
  z: JACK_TERMINALS[name].z,
  group: index,
});

const TERMINAL_HOLES = [terminal('tip', 0), terminal('sleeve', 1)];

export const JACK_HOLES: HoleSet = {
  holes: TERMINAL_HOLES,
  groups: [[0], [1]],
  hole: (name) => TERMINAL_HOLES.find((h) => h.name === name),
};

export const isJackTerminal = (hole: string): hole is JackTerminalName => hole === 'tip' || hole === 'sleeve';

export const jackTerminalWorld = (
  x: number,
  z: number,
  name: JackTerminalName,
): { x: number; y: number; z: number } => {
  const t = JACK_TERMINALS[name];
  return { x: x + t.x, y: t.y, z: z + t.z };
};
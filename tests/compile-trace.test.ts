import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { circuitFromDoc } from '../src/engine/compile/analyze/doc-to-layout.js';
import { deskTraceFor } from '../src/engine/compile/analyze/desk-trace.js';
import { compilePinKey } from '../src/engine/compile/analyze/pin-keys.js';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';
import { PARTS } from '../src/engine/parts.js';
import { pinTraceView } from '../src/ui/pin-trace.js';

const readCircuit = (name: string) =>
  readFileSync(join(import.meta.dirname, '../circuits', name), 'utf8');

describe('desk pin trace', () => {
  it('round-trips breadboard-debug and names GND on Pico ground', () => {
    const { doc } = compileFromYaml(readCircuit('breadboard-debug.yaml'));
    expect(doc.compileMeta?.declaredNets.some((n) => n.name === 'GND')).toBe(true);

    const circuit = circuitFromDoc(doc);
    expect(circuit).not.toBeNull();
    expect(circuit!.offBoard.some((p) => p.ref === 'J1')).toBe(true);

    const desk = deskTraceFor(doc);
    expect(desk).not.toBeNull();

    const pico = doc.parts.find((p) => p.id === 'PICO')!;
    const pinKey = compilePinKey(pico, PARTS['pico-h'], 2);
    expect(pinKey).toBe('PICO.3');

    const view = pinTraceView(pinKey, desk!);
    expect(view?.net).toBe('GND');
    expect(view?.hole).not.toBe('non posée');
  });
});
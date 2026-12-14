import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BB400_PROFILE } from '../src/engine/compile/board/profile.js';
import { parseHole } from '../src/engine/compile/intent/hole-ref.js';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';
import { lintDeclaredNetlist } from '../src/engine/compile/lvs/netlist-lint.js';
import { parseNetlistYaml } from '../src/engine/compile/intent/parse-doc.js';
import { checkPlacement } from '../src/engine/compile/lvs/placement.js';
import { holeKey } from '../src/engine/circuit.js';
import { coveredHoles } from '../src/view/covered.js';

describe('compile board profile', () => {
  it('accepts column 30 on perma1609 / bb400', () => {
    expect(parseHole('30j', BB400_PROFILE)).toEqual({ kind: 'main', col: 30, row: 'j' });
    expect(() => parseHole('31a', BB400_PROFILE)).toThrow(/30/);
  });

  it('lints clocker 3-board netlists cleanly with no SKiDL N$* fake nets', () => {
    for (const file of [
      'circuits/clocker/clocker-perfboard.netlist.yaml',
      'circuits/clocker/clocker-perfboard-card-a.netlist.yaml',
      'circuits/clocker/clocker-perfboard-card-b.netlist.yaml',
      'circuits/clocker/clocker-perfboard-iso.netlist.yaml',
    ]) {
      const text = readFileSync(file, 'utf8');
      expect(text).not.toMatch(/\n  N\$\d+:\n/);
      const netlist = parseNetlistYaml(text);
      expect(lintDeclaredNetlist(netlist).findings).toEqual([]);
    }
  });

  it('exports VBUS including U9.2 from KiCad netlist on combined + ISO board', () => {
    const combined = readFileSync('circuits/clocker/clocker-perfboard.netlist.yaml', 'utf8');
    expect(combined).toMatch(/\n  VBUS:\n/);
    expect(combined).toContain('U9.2');
    const iso = readFileSync('circuits/clocker/clocker-perfboard-iso.netlist.yaml', 'utf8');
    expect(iso).toContain('U9.2');
  });

  it('auto-solves breadboard-debug netlist with geometric LVS clean', () => {
    const text = readFileSync('circuits/breadboard-debug.netlist.yaml', 'utf8');
    const { lvs } = compileFromYaml(text);
    expect(lvs.findings).toEqual([]);
  });

  it('compiles all 3 individual clocker boards with geometric LVS clean', () => {
    for (const file of [
      'circuits/clocker/clocker-perfboard-card-a.yaml',
      'circuits/clocker/clocker-perfboard-card-b.yaml',
      'circuits/clocker/clocker-perfboard-iso.yaml',
    ]) {
      const text = readFileSync(file, 'utf8');
      const { lvs, layout } = compileFromYaml(text);
      expect(lvs.findings).toEqual([]);
      expect(checkPlacement(layout, { profile: BB400_PROFILE }).filter((f) => f.severity === 'error')).toEqual([]);
    }
  });

  it('compiles full 3-board clocker perfboard desk (2× perma1609 + bb400) LVS-clean with galvanic isolation', () => {
    const text = readFileSync('circuits/clocker/clocker-perfboard-desk.yaml', 'utf8');
    const { doc, lvs, layout } = compileFromYaml(text);
    expect(lvs.findings).toEqual([]);
    expect(checkPlacement(layout, { profile: BB400_PROFILE }).filter((f) => f.severity === 'error')).toEqual([]);

    expect(doc.boards.map((b) => [b.id, b.type])).toEqual([
      ['card-a', 'perma1609'],
      ['card-b', 'perma1609'],
      ['board-iso', 'bb400'],
    ]);
    expect(doc.parts).toHaveLength(62);

    // Off-board DIN-5 and 3.5 mm jack wires are emitted.
    expect(doc.wires.some((w) => w.a.board === 'J6' || w.b.board === 'J6')).toBe(true);
    expect(doc.wires.some((w) => w.a.board === 'J7' || w.b.board === 'J7')).toBe(true);
    expect(doc.wires.some((w) => w.a.board === 'J1' || w.b.board === 'J1')).toBe(true);

    // Galvanic isolation: GND and GND_ISO never share an extracted net.
    expect(lvs.extraction.netOfPin.get('U9.1')).not.toBe(lvs.extraction.netOfPin.get('U9.3'));
    expect(lvs.extraction.netOfPin.get('U9.2')).not.toBe(lvs.extraction.netOfPin.get('U9.4'));

    // No wires under Pico (card-a cols 1–20, rows d–g) and zero 3D coveredHoles violations.
    const covered = coveredHoles(doc);
    for (const w of doc.wires) {
      for (const end of [w.a, w.b]) {
        expect(covered.has(holeKey(end))).toBe(false);
        if (end.board === 'card-a') {
          const m = /^([d-g])(\d+)$/.exec(end.hole);
          expect(m !== null && Number(m[2]) >= 1 && Number(m[2]) <= 20).toBe(false);
        }
      }
    }
    for (const p of doc.parts) {
      for (const pin of p.pins) {
        const owner = covered.get(holeKey(pin));
        expect(owner === undefined || owner === p.id).toBe(true);
      }
    }
  });

  it('compiles 2× bb830 full-breadboard bench prototype LVS-clean with galvanic isolation and no 3D body collisions', () => {
    const text = readFileSync('circuits/clocker/clocker-breadboard-2x830.yaml', 'utf8');
    const { doc, lvs, layout } = compileFromYaml(text);
    expect(lvs.findings).toEqual([]);
    expect(checkPlacement(layout).filter((f) => f.severity === 'error')).toEqual([]);

    expect(doc.boards.map((b) => [b.id, b.type])).toEqual([
      ['bb-mcu', 'bb830'],
      ['bb-iso', 'bb830'],
    ]);
    expect(doc.parts).toHaveLength(62);
    expect(lvs.extraction.netOfPin.get('U9.1')).not.toBe(lvs.extraction.netOfPin.get('U9.3'));
    expect(lvs.extraction.netOfPin.get('U9.2')).not.toBe(lvs.extraction.netOfPin.get('U9.4'));

    const covered = coveredHoles(doc);
    for (const w of doc.wires) {
      for (const end of [w.a, w.b]) {
        expect(covered.has(holeKey(end))).toBe(false);
        if (end.board === 'bb-mcu') {
          const m = /^([d-g])(\d+)$/.exec(end.hole);
          expect(m !== null && Number(m[2]) >= 1 && Number(m[2]) <= 20).toBe(false);
        }
      }
    }
    for (const p of doc.parts) {
      for (const pin of p.pins) {
        const owner = covered.get(holeKey(pin));
        expect(owner === undefined || owner === p.id).toBe(true);
      }
    }
  });
});

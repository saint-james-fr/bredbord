import { parse as parseYaml } from 'yaml';
import { emitCircuitDoc } from './emit/circuit-doc.js';
import { loadNetlist } from './intent/load.js';
import type { NetlistDoc } from './intent/parse-doc.js';
import { runLvs } from './lvs/lvs.js';
import type { BoardOptions } from './board/layout.js';

export const compileFromYaml = (text: string) => {
  const doc = parseYaml(text) as NetlistDoc;
  if (doc === null || typeof doc !== 'object') throw new Error('YAML invalide');
  const circuit = loadNetlist(text);
  const boardOpts: BoardOptions = doc.board?.splitRails === true ? { splitRails: true } : {};
  const emitted = emitCircuitDoc(circuit, doc);
  return { ...emitted, boardOpts };
};

export const lvsFromYaml = (text: string) => {
  const circuit = loadNetlist(text);
  const doc = parseYaml(text) as NetlistDoc;
  const boardOpts: BoardOptions = doc.board?.splitRails === true ? { splitRails: true } : {};
  return runLvs(circuit, boardOpts);
};
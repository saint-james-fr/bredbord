import type { BoardType } from '../../breadboard.js';

/** Map YAML `parts[].type` (+ optional `part`) to bredbord `PartDoc.def`. */
export const bredbordDefForYamlType = (
  type: string,
  part?: string,
  extras?: { color?: string },
): string => {
  switch (type) {
    case 'pico-h':
      return 'pico-h';
    case 'dip':
      if (part === 'SN74AHCT125N') return '74AHCT125';
      return part ?? '74LS08';
    case 'resistor':
      return 'resistor';
    case 'cap-ceramic':
      return 'cap-ceramic';
    case 'led-5mm': {
      const map: Record<string, string> = {
        rouge: 'led-red',
        verte: 'led-green',
        jaune: 'led-yellow',
        bleue: 'led-blue',
        blanche: 'led-white',
      };
      return map[extras?.color ?? 'rouge'] ?? 'led-red';
    }
    case 'jack-3.5mm':
      return 'jack-3.5mm';
    default:
      throw new Error(`Type YAML sans correspondance bredbord : « ${type} »`);
  }
};

export type CompileMeta = {
  project?: string;
  board?: BoardType;
  desk?: { boards: { id: string; type: BoardType; x: number; z: number }[] };
};

export const defaultMeta = (): CompileMeta => ({
  board: 'bb830',
  desk: { boards: [{ id: 'b1', type: 'bb830', x: 0, z: 0 }] },
});
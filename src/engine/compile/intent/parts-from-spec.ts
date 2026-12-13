import {
  CERAMIC_DISC,
  dip,
  LED_5MM,
  PICO_H,
  RESISTOR_QUARTER_WATT,
  SN74AHCT125N,
} from "../layout/parts-catalog.js";
import type { FlexiblePart, RigidPart } from "../layout/parts-types.js";
import type { OffBoardPart, Render } from "../layout/types.js";
import { NetlistError } from "./errors.js";
import { parseOhms } from "./values.js";

export type PartSpec = {
  type: string;
  part?: string;
  value?: string | number;
  color?: string;
  pins?: number;
  offBoard?: { x: number; y: number; z: number };
  terminals?: string[];
};

const fail: (message: string) => never = (message) => {
  throw new NetlistError(message);
};

const KNOWN_DIPS: Readonly<Record<string, RigidPart>> = {
  SN74AHCT125N,
};

const LED_COLORS: Readonly<Record<string, number>> = {
  rouge: 0xe0392b,
  verte: 0x3cd04a,
  jaune: 0xe8c22e,
  bleue: 0x3aa0dd,
  blanche: 0xf2f2f2,
};

export const RIGID_TYPES = new Set(["pico-h", "dip"]);
export const FLEXIBLE_TYPES = new Set(["resistor", "cap-ceramic", "led-5mm"]);

export const rigidDef = (ref: string, spec: PartSpec): RigidPart => {
  switch (spec.type) {
    case "pico-h":
      return PICO_H;
    case "dip": {
      if (spec.part !== undefined && KNOWN_DIPS[spec.part] !== undefined) {
        return KNOWN_DIPS[spec.part]!;
      }
      const pins = spec.pins ?? fail(`${ref} : un DIP générique demande « pins: »`);
      return dip(pins as number, {}, spec.part ?? `DIP-${pins}`);
    }
    default:
      return fail(`${ref} : type de boîtier rigide inconnu « ${spec.type} »`);
  }
};

export const flexibleDef = (ref: string, spec: PartSpec): { def: FlexiblePart; render: Render } => {
  switch (spec.type) {
    case "resistor":
      return {
        def: RESISTOR_QUARTER_WATT,
        render: {
          kind: "resistor",
          ohms: parseOhms(spec.value ?? fail(`${ref} : une résistance demande « value: »`)),
        },
      };
    case "cap-ceramic":
      return {
        def: CERAMIC_DISC,
        render: { kind: "cap", value: String(spec.value ?? "") },
      };
    case "led-5mm":
      return {
        def: LED_5MM,
        render: { kind: "led", color: LED_COLORS[spec.color ?? "rouge"] ?? LED_COLORS["rouge"]! },
      };
    default:
      return fail(`${ref} : type de composant souple inconnu « ${spec.type} »`);
  }
};

export const offBoardFromSpec = (ref: string, spec: PartSpec): OffBoardPart => ({
  ref,
  type: spec.type,
  at: spec.offBoard ?? fail(`${ref} : une pièce hors planche demande « offBoard: »`),
  terminals: spec.terminals ?? fail(`${ref} : une pièce hors planche demande « terminals: »`),
});
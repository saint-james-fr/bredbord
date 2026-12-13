import type { FlexiblePart, FootprintPin, RigidPart } from "./parts-types.js";

/**
 * Brochage du Raspberry Pi Pico H. Les masses tombent toutes les cinq pattes
 * (3, 8, 13, 18, 23, 28, 38) ; la 33 est AGND.
 */
const PICO_PIN_NAMES: Readonly<Record<number, string>> = {
  1: "GP0", 2: "GP1", 3: "GND", 4: "GP2", 5: "GP3",
  6: "GP4", 7: "GP5", 8: "GND", 9: "GP6", 10: "GP7",
  11: "GP8", 12: "GP9", 13: "GND", 14: "GP10", 15: "GP11",
  16: "GP12", 17: "GP13", 18: "GND", 19: "GP14", 20: "GP15",
  21: "GP16", 22: "GP17", 23: "GND", 24: "GP18", 25: "GP19",
  26: "GP20", 27: "GP21", 28: "GND", 29: "GP22", 30: "RUN",
  31: "GP26", 32: "GP27", 33: "AGND", 34: "GP28", 35: "ADC_VREF",
  36: "3V3", 37: "3V3_EN", 38: "GND", 39: "VSYS", 40: "VBUS",
};

/**
 * Le Pico se pose USB vers les x négatifs : pattes 1→20 le long de la rangée
 * d'ancrage, 21→40 en retour sur la rangée d'en face. Les pattes 1 et 40 se
 * retrouvent donc dans la même colonne, comme sur la carte réelle.
 */
const picoPins = (): FootprintPin[] => {
  const pins: FootprintPin[] = [];
  for (let n = 1; n <= 20; n++) {
    pins.push({ id: String(n), name: PICO_PIN_NAMES[n]!, dcol: n - 1, drow: 0 });
  }
  for (let n = 21; n <= 40; n++) {
    pins.push({ id: String(n), name: PICO_PIN_NAMES[n]!, dcol: 40 - n, drow: -5 });
  }
  return pins;
};

export const PICO_H: RigidPart = {
  kind: "rigid",
  type: "pico-h",
  label: "Pico H",
  pins: picoPins(),
  rowSpanMm: 17.78,
  body: { width: 51, depth: 21, height: 1.0, color: 0x1f6b3a },
};

const DIP_NARROW_BODY_DEPTH = 6.35;

/**
 * DIP à boîtier étroit, encoche vers les x négatifs : pattes 1→n/2 sur la rangée
 * d'ancrage, puis retour sur la rangée d'en face.
 */
export const dip = (pinCount: number, names: Readonly<Record<number, string>>, label: string): RigidPart => {
  if (pinCount % 2 !== 0) throw new Error("Un DIP a un nombre pair de pattes");
  const perSide = pinCount / 2;
  const pins: FootprintPin[] = [];
  for (let n = 1; n <= perSide; n++) {
    pins.push({ id: String(n), name: names[n] ?? "", dcol: n - 1, drow: 0 });
  }
  for (let n = perSide + 1; n <= pinCount; n++) {
    pins.push({ id: String(n), name: names[n] ?? "", dcol: pinCount - n, drow: -1 });
  }
  return {
    kind: "rigid",
    type: `dip-${pinCount}`,
    label,
    pins,
    rowSpanMm: 7.62,
    body: {
      width: (perSide - 1) * 2.54 + 1.9,
      depth: DIP_NARROW_BODY_DEPTH,
      height: 3.4,
      color: 0x15151a,
    },
  };
};

export const SN74AHCT125N = dip(
  14,
  {
    1: "/1OE", 2: "1A", 3: "1Y", 4: "/2OE", 5: "2A", 6: "2Y", 7: "GND",
    8: "3Y", 9: "3A", 10: "/3OE", 11: "4Y", 12: "4A", 13: "/4OE", 14: "VCC",
  },
  "SN74AHCT125N",
);

/** Yageo CFR 1/4 W : corps 6,3 × 2,4 mm, pattes assez longues pour ~30 mm d'écart. */
export const RESISTOR_QUARTER_WATT: FlexiblePart = {
  kind: "flexible",
  type: "resistor-axial",
  leads: ["1", "2"],
  minSpanMm: 8.9,
  maxSpanMm: 30,
};

export const CERAMIC_DISC: FlexiblePart = {
  kind: "flexible",
  type: "cap-ceramic",
  leads: ["1", "2"],
  minSpanMm: 2.54,
  maxSpanMm: 10,
};

export const LED_5MM: FlexiblePart = {
  kind: "flexible",
  type: "led-5mm",
  leads: ["a", "k"],
  minSpanMm: 2.54,
  maxSpanMm: 7.62,
};

/** Codes couleur des anneaux, indexés par chiffre puis multiplicateur. */
export const BAND_COLORS = [
  0x111111, 0x6b3f1d, 0xc0392b, 0xe07b20, 0xe3c01c,
  0x3c9b3c, 0x2c5aa0, 0x7d4b9e, 0x9a9a9a, 0xf0f0f0,
] as const;

export const GOLD_BAND = 0xc9a227;

/** `1k` → anneaux marron-noir-rouge-or. */
export const resistorBands = (ohms: number): number[] => {
  const exponent = Math.max(0, Math.floor(Math.log10(ohms)) - 1);
  const significant = Math.round(ohms / 10 ** exponent);
  const first = Math.floor(significant / 10);
  const second = significant % 10;
  return [BAND_COLORS[first]!, BAND_COLORS[second]!, BAND_COLORS[exponent]!, GOLD_BAND];
};

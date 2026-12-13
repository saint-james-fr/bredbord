import { NetlistError } from "./errors.js";

/** `100k` → 100000, `4M7` → 4700000, `220` → 220. YAML rend `220` en nombre. */
export const parseOhms = (value: string | number): number => {
  const text = String(value);
  const match = /^(\d+(?:\.\d+)?)([kKmM]?)(\d*)$/.exec(text.trim().replace(/[Ωω]$/, ""));
  if (match === null) throw new NetlistError(`Valeur de résistance illisible : « ${text} »`);
  const [, whole = "", suffix = "", fraction = ""] = match;
  const scale = suffix === "" ? 1 : suffix.toLowerCase() === "k" ? 1e3 : 1e6;
  return Math.round(Number(fraction === "" ? whole : `${whole}.${fraction}`) * scale);
};
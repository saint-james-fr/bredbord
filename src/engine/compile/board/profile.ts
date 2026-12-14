import type { BoardType } from "../../breadboard.js";
import { COLUMNS, RAIL_HOLES } from "./spec.js";

/** Compile-time grid (hole naming); desk `BoardType` may differ visually (`perma1609`). */
export type CompileBoardKind = "bb830" | "bb400" | "perma1609";

export type CompileBoardProfile = {
  readonly kind: CompileBoardKind;
  readonly columns: number;
  readonly railHoles: number;
};

export const BB830_PROFILE: CompileBoardProfile = {
  kind: "bb830",
  columns: COLUMNS,
  railHoles: RAIL_HOLES,
};

export const BB400_PROFILE: CompileBoardProfile = {
  kind: "bb400",
  columns: 30,
  railHoles: 25,
};

/** Same hole grid as `bb400` (SparkFun Perma-Proto Half 1609). */
export const PERMA1609_PROFILE: CompileBoardProfile = {
  kind: "perma1609",
  columns: 30,
  railHoles: 25,
};

const BY_KIND: Readonly<Record<CompileBoardKind, CompileBoardProfile>> = {
  bb830: BB830_PROFILE,
  bb400: BB400_PROFILE,
  perma1609: PERMA1609_PROFILE,
};

export const profileForKind = (kind: string): CompileBoardProfile => {
  if (kind === "bb830" || kind === "bb400" || kind === "perma1609") return BY_KIND[kind];
  throw new Error(`Profil de planche inconnu : « ${kind} » (attendu bb830, bb400, perma1609)`);
};

export const deskBoardTypeForProfile = (profile: CompileBoardProfile): BoardType => {
  switch (profile.kind) {
    case "bb830":
      return "bb830";
    case "bb400":
      return "bb400";
    case "perma1609":
      return "perma1609";
    default: {
      const _exhaustive: never = profile.kind;
      return _exhaustive;
    }
  }
};
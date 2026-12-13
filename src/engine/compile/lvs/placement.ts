import { formatHole, holePosition, type Hole, type MainHole } from "../board/layout.js";
import { RAVINE_SPAN } from "../board/spec.js";
import { bodyBlocksHole, horizontalBodies } from "./clearance-geometry.js";
import { isDupontAgainstFlexLead, roomiestRowNear } from "../geometry/dupont-clearance.js";
import { pinHole, type RigidPlacement } from "../layout/parts-types.js";
import { isHole, type Circuit, type Endpoint } from "../layout/types.js";

export type Severity = "error" | "warning";

export type Finding = {
  severity: Severity;
  code: string;
  ref: string;
  message: string;
};

const distance = (a: Hole, b: Hole): number => {
  const pa = holePosition(a);
  const pb = holePosition(b);
  return Math.hypot(pa.x - pb.x, pa.z - pb.z);
};

const round = (value: number) => Math.round(value * 100) / 100;

/** Les cotes sont au centième de millimètre ; en deçà c'est du bruit flottant. */
const TOLERANCE = 0.01;

const checkWireFlexCrowding = (circuit: Circuit): Finding[] => {
  const findings: Finding[] = [];
  const flexLeads: { ref: string; hole: MainHole }[] = [];
  for (const item of circuit.flexible) {
    item.at.forEach((hole, i) => {
      if (hole.kind !== "main") return;
      flexLeads.push({ ref: `${item.ref}.${item.def.leads[i]}`, hole });
    });
  }

  circuit.wires.forEach((wire, wireIndex) => {
    const wireLabel = `fil #${wireIndex + 1}`;
    for (const end of [wire.from, wire.to]) {
      if (!isHole(end) || end.kind !== "main") continue;
      for (const lead of flexLeads) {
        if (formatHole(end) === formatHole(lead.hole)) continue;
        if (!isDupontAgainstFlexLead(end, lead.hole)) continue;
        const roomier = `${lead.hole.col}${roomiestRowNear(lead.hole)}`;
        findings.push({
          severity: "warning",
          code: "encombrement",
          ref: formatHole(end),
          message: `${wireLabel} et ${lead.ref} sur la colonne ${end.col} mais rangées voisines — connecteur Dupont et patte se mordent ; écarter le fil dans la même demi-colonne (ex. ${roomier})`,
        });
      }
    }
  });

  return findings;
};

const checkHorizontalBodyWireCrossing = (circuit: Circuit): Finding[] => {
  const findings: Finding[] = [];
  const bodies = horizontalBodies(circuit.flexible);

  circuit.wires.forEach((wire, wireIndex) => {
    const wireLabel = `fil #${wireIndex + 1}`;
    for (const end of [wire.from, wire.to]) {
      if (!isHole(end) || end.kind !== "main") continue;
      if (!bodyBlocksHole(bodies, end)) continue;
      const body = bodies.find(
        (b) => b.row === end.row && end.col > b.colLo && end.col < b.colHi,
      )!;
      findings.push({
        severity: "error",
        code: "corps-souple",
        ref: formatHole(end),
        message: `${wireLabel} sur ${formatHole(end)} : le corps de ${body.ref} occupe ${body.colLo}${body.row}–${body.colHi}${body.row}`,
      });
    }
  });
  return findings;
};

const checkRigid = (placement: RigidPlacement): Finding[] => {
  const findings: Finding[] = [];
  let holes: Hole[];
  try {
    holes = placement.def.pins.map((pin) => pinHole(placement, pin.id));
  } catch (error) {
    return [
      {
        severity: "error",
        code: "hors-planche",
        ref: placement.ref,
        message: `pose impossible : ${(error as Error).message}`,
      },
    ];
  }

  const zs = holes.map((hole) => holePosition(hole).z);
  const span = Math.max(...zs) - Math.min(...zs);
  if (round(span) !== round(placement.def.rowSpanMm)) {
    findings.push({
      severity: "error",
      code: "entraxe",
      ref: placement.ref,
      message: `entraxe ${round(span)} mm entre les deux rangées de pattes, le boîtier impose ${placement.def.rowSpanMm} mm`,
    });
  }

  if (placement.def.rowSpanMm >= RAVINE_SPAN) {
    const straddles = zs.some((z) => z > 0) && zs.some((z) => z < 0);
    if (!straddles) {
      findings.push({
        severity: "error",
        code: "ravine",
        ref: placement.ref,
        message: "le boîtier doit enjamber la ravine, ses deux rangées sont du même côté",
      });
    }
  }

  return findings;
};

export const checkPlacement = (circuit: Circuit): Finding[] => {
  const findings: Finding[] = [];

  for (const placement of circuit.rigid) findings.push(...checkRigid(placement));

  for (const item of circuit.flexible) {
    const span = distance(item.at[0], item.at[1]);
    if (span < item.def.minSpanMm - TOLERANCE) {
      findings.push({
        severity: "error",
        code: "trop-serré",
        ref: item.ref,
        message: `${round(span)} mm entre les deux trous, le corps et ses coudes demandent au moins ${item.def.minSpanMm} mm — à monter debout`,
      });
    }
    if (span > item.def.maxSpanMm + TOLERANCE) {
      findings.push({
        severity: "error",
        code: "trop-écarté",
        ref: item.ref,
        message: `${round(span)} mm entre les deux trous, les pattes n'atteignent que ${item.def.maxSpanMm} mm`,
      });
    }
  }

  const occupants = new Map<string, string[]>();
  const claim = (endpoint: Endpoint, by: string) => {
    if (!isHole(endpoint)) return;
    const key = formatHole(endpoint);
    occupants.set(key, [...(occupants.get(key) ?? []), by]);
  };

  for (const placement of circuit.rigid) {
    for (const pin of placement.def.pins) {
      try {
        claim(pinHole(placement, pin.id), `${placement.ref}.${pin.id}`);
      } catch {
        /* déjà signalé par checkRigid */
      }
    }
  }
  for (const item of circuit.flexible) {
    item.at.forEach((hole, i) => claim(hole, `${item.ref}.${item.def.leads[i]}`));
  }
  circuit.wires.forEach((wire, i) => {
    claim(wire.from, `fil #${i + 1}`);
    claim(wire.to, `fil #${i + 1}`);
  });

  for (const [key, users] of occupants) {
    if (users.length > 1) {
      findings.push({
        severity: "error",
        code: "trou-occupé",
        ref: key,
        message: `${users.length} pattes dans le même trou : ${users.join(", ")}`,
      });
    }
  }

  findings.push(...checkWireFlexCrowding(circuit));
  findings.push(...checkHorizontalBodyWireCrossing(circuit));

  return findings;
};

export const formatFindings = (findings: readonly Finding[]): string =>
  findings.length === 0
    ? "placement conforme"
    : findings
        .map((f) => `${f.severity === "error" ? "✗" : "!"} [${f.code}] ${f.ref} — ${f.message}`)
        .join("\n");

import { formatHole } from "../board/layout.js";
import type { Extraction } from "../lvs/extract.js";
import { roleForNet } from "../layout/net-colors.js";
import { isHole, type Circuit, type Endpoint } from "./types.js";

const labelOf = (endpoint: Endpoint): string =>
  isHole(endpoint) ? formatHole(endpoint) : endpoint.ref;

/**
 * Donne à chaque fil la couleur de son net — pas celle qu'on aurait choisie en
 * l'écrivant, celle du net que l'extracteur a effectivement trouvé au bout.
 * Un fil rouge l'est donc parce qu'il porte vraiment l'alimentation.
 */
export const withWireRoles = (
  circuit: Circuit,
  extraction: Extraction,
  names: ReadonlyMap<string, string>,
): Circuit => ({
  ...circuit,
  wires: circuit.wires.map((wire) => {
    const id = extraction.netOfNode.get(labelOf(wire.from));
    return { ...wire, role: roleForNet(id === undefined ? undefined : names.get(id)) };
  }),
});

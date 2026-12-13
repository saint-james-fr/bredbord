# Clocker compile extensions

Agent-facing part mappings for the Clocker hardware netlists. Core footprints live in
`src/engine/compile/layout/parts-catalog.ts`; bredbord `def` ids are in
`src/engine/compile/catalog/registry.ts`.

Add a new Clocker-only component:

1. Extend `parts-catalog.ts` (footprint) if the type slug is new.
2. Map `bredbordDefForYamlType` in `registry.ts` (or add a bredbord `PartDef` in `parts.ts`).
3. Add an example under `circuits/clocker/` and run `npm run lvs -- circuits/clocker/….yaml`.
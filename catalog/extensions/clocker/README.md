# Clocker compile extensions

Agent-facing part mappings and 3-board perfboard workflow for Clocker. Core footprints live in
`src/engine/compile/layout/parts-catalog.ts`; bredbord `def` ids are in
`src/engine/compile/catalog/registry.ts`.

## 3-board physical topology (2× `perma1609` + 1× `bb400`)

Because a single 30-column Perma-Proto Half holds Pico (cols 1–20) + `U1` (cols 21–27) with only
3 columns left, the Clocker perfboard is partitioned cleanly across **2× Perma-Proto Half**
(`perma1609`, 30 cols) + **1× complement breadboard** (`bb400`, 30 cols) for the entire galvanic
isolation stage:

| Board | Type | Contents | LVS |
| --- | --- | --- | --- |
| `card-a` | `perma1609` | Pico H (`A1`), clock buffer (`U1`), swing pot (`RV1`), LED (`D1`), pull-downs/caps | Full geometric LVS |
| `card-b` | `perma1609` | RUN buffer (`U2`), MIDI IN (`U8`/`D2`/`J6`), MIDI OUT (`U10`/`Q1`/`J7`) | Full geometric LVS |
| `board-iso` | `bb400` | `B0505S` (`U9`), 5× `TLP2355` (`U3`–`U7`), `680 Ω`/`1 kΩ` stages, `J1`–`J5` (ravine = galvanic barrier: `bottom` rails = MCU, `top` rails = ISO) | Full geometric LVS |

## Regenerate & compile (single command flow)

```bash
# 1. Import KiCad netlist (drops SKiDL NCNet N$* into unconnected, disjoint 3-board split)
npx tsx scripts/kicad-net-to-bredbord-yaml.mts \
  ../clocker/hardware/skidl/generated/perfboard/clocker-perfboard.net \
  circuits/clocker/clocker-perfboard.netlist.yaml

# 2. Deterministic strip-aware placement + routing (verifies LVS + clearance in-process)
npx tsx scripts/build-clocker-perfboard-layout.mts

# 3. Compile desk JSONs for bredbord 3D UI
npm run lvs -- circuits/clocker/clocker-perfboard-desk.yaml
npm run compile -- circuits/clocker/clocker-perfboard-desk.yaml \
  -o agent-out/clocker-perfboard-desk.breadboard.json

# Pure breadboard bench prototype (2× bb830, 63 cols each: bb-mcu + bb-iso)
npm run lvs -- circuits/clocker/clocker-breadboard-2x830.yaml
npm run compile -- circuits/clocker/clocker-breadboard-2x830.yaml \
  -o agent-out/clocker-breadboard-2x830.breadboard.json
```

Open `agent-out/clocker-perfboard-desk.breadboard.json` in the bredbord desk via `npm run dev` →
Menu → **Open workspace** (or Import JSON).

## YAML types (Clocker)

| `type` | Notes |
| --- | --- |
| `pico-h`, `dip` + `SN74AHCT125N` / `SN74HC04N` | DIP across ravine `e/f` |
| `b0505s` | Isolated 5 V DC-DC (4-pin across ravine: pins 1–2 MCU on `f`, pins 3–4 ISO on `e`) |
| `tlp-optocoupler` | TLP2355 / TLP2361 on BOB-13655 (DIP-6 across ravine, pin 2 = NC) |
| `potentiometer`, `nmos-2n7000` | Single-row 3-pin parts |
| `cap-electrolytic`, `diode`, `din5`, `jack-3.5mm` | Panel jacks (`J1`–`J7`) are off-board |

## Board profile

Set `meta.board` or `board.kind` to `perma1609`, `bb400`, or `bb830` (default). Multi-board files
declare each board's `id`, `type`, `x`, and `z` under `meta.desk.boards` and scope placements/wires
with `board:` / `card-a>30e`.

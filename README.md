# Bredbord

A free 3D breadboard simulator that runs in the browser.

**Try it:** [bredbord](https://bredbord.vercel.app/)

![The 4-bit counter example running, with the app around it](media/bredbord.gif)

Ben Eater's breadboard computer [videos](https://www.youtube.com/playlist?list=PLowKtXNTBypGqImE405J2565dvjafglHU) were a huge inspiration for this. Most of the chips from his 8-bit and 6502 builds are here. There are probably some issues so beware. Full builds might still be laggy, trying to improve performance.

There's also an Android app, with the same simulator and Community: [bredbord-app](https://github.com/qs-1/bredbord-app).

<img src="media/app/simulator.jpg" width="240" alt="The simulator"> <img src="media/app/community.jpg" width="240" alt="Community"> <img src="media/app/profile.jpg" width="240" alt="A person's page">

On a phone, the site opens the app's own screens in the browser.

## Parts

![Every part](media/parts.png)

- Breadboards, power rails, a power module (5 V / 3.3 V)
- Resistors, capacitors, LEDs, diodes, transistors, potentiometers
- Push buttons, slide switches, DIP switches, 7-segment displays, LED bar graph, 16×2 LCD
- 74LS00, 02, 04, 08, 10, 11, 14, 27, 32, 47, 74, 76, 86, 107, 125, 138, 139, 157, 161, 173, 189, 193, 245, 273, 283, 74HC153, 165, 595, NE555
- 28C16 and AT28C256 EEPROMs, 62256 RAM, W65C02S CPU
- Arduino Nano (runs ATmega328P `.hex` files)

![The 6502 Hello world example: a W65C02S, an EEPROM holding its program and an LCD that types Hello, world!](media/6502.gif)

## Accuracy

Checked against ngspice: a 555's period comes out within 2 %, and a 2N3904 switch's base and collector currents within 2 % and 6 %. Transistors are modelled for switching, so amplifiers won't be accurate. The 6502 passes Klaus Dormann's functional tests.

## Running it locally

Needs Node 22 or later.

```bash
npm install
npm run dev
```

`npm test` runs the tests, `npm run typecheck` checks types, `npm run format` formats the code. [ARCHITECTURE.md](ARCHITECTURE.md) explains how the code is laid out.

## Netlist YAML compile (this fork)

This tree adds a **YAML → layout → LVS → desk JSON** pipeline (breadborder-style netlists) on top of upstream bredbord.

| Command | Purpose |
| --- | --- |
| `npm run compile -- circuits/foo.yaml -o out.breadboard.json` | Emit a `CircuitDoc` for File → Open |
| `npm run lvs -- circuits/foo.yaml` | Layout-vs-schematic check (exit ≠ 0 if findings) |
| `npm run mcp` | MCP server for agents (`circuits_*`, `netlist_lvs`, `netlist_compile`) — see [AGENTS.md](AGENTS.md) |

**In the app:** File → **Import netlist YAML**, or open with query params (bookmark these — the app strips the query string after load):

| URL | Loads |
| --- | --- |
| `http://localhost:5173/app/?netlist=breadboard-debug` | Compile `public/circuits/breadboard-debug.yaml` on open |
| `http://localhost:5173/app/?desk=breadboard-debug` | Prebuilt `public/circuits/breadboard-debug.breadboard.json` (faster) |

Slug = basename without extension; the file must live under `public/circuits/`.

### What lives where

| Path | In git? | Role |
| --- | --- | --- |
| `circuits/*.yaml` | Yes | **Source of truth** for netlists (edit here, run LVS/compile) |
| `public/circuits/*` | Yes | URL presets (`?netlist=` / `?desk=`) and shipped examples |
| `agent-out/*.breadboard.json` | No (gitignored) | Dev **workspaces** — named desk snapshots on disk |

### Another machine

1. `git clone` / `git pull`, `npm install`, copy `.env.example` → `.env` (`VITE_LOCAL_ONLY=true` for offline desk + workspace menu).
2. `npm run dev`, open `http://localhost:5173/app/?desk=<slug>` or `?netlist=<slug>` for anything under `public/circuits/`.
3. Private layouts from your other PC are **not** in git. Either recompile from YAML (`npm run compile -- circuits/foo.yaml -o agent-out/foo.breadboard.json`) or copy JSON into `agent-out/`. To share a stable link across machines, put the compiled JSON in `public/circuits/` and commit it, then use `?desk=<slug>`.

Agent/MCP details: [AGENTS.md](AGENTS.md).

### Workspaces (local dev)

**Save to workspace…** / **Open workspace** (File menu when `npm run dev` is running) read and write `agent-out/<slug>.breadboard.json` via `/api/workspaces`. Use them when:

- You hand-tweak the desk after import and want to resume without recompiling YAML.
- MCP `netlist_compile` targets `deskJsonPath: agent-out/<slug>.breadboard.json` and you open it from the menu.
- You keep several WIP boards without committing JSON to `public/circuits/`.

A workspace is a full `CircuitDoc` snapshot (parts, wires, placement, `compileMeta` for pin trace). It does not replace YAML for review or portability — prefer `circuits/*.yaml` when you care about diffs and LVS. **File → Save to file…** is the same JSON without the `agent-out/` slot. If the dev API is unavailable, saves fall back to a browser-only mirror in `localStorage` (same profile, not synced).

**Pin trace:** select a part, open **Pins**, click a pin — declared net name, peers, Dupont wires, and strip dots (compile imports only). Compiled desks store `compileMeta` (net names) in the saved JSON.

## Contributing

Issues and pull requests are welcome!

## License

MIT. Third-party libraries and fonts are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

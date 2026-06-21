# THE FERRYMAN'S DUE

A small turn-based RPG, played in one sitting: three passengers to ferry across a night river, three casual fights, one shrine to spend your toll at, and one boss who used to have your job. Built as a demo of three things — game **logic**, **storytelling**, and **math-tested balance** — with the test harness included so the third claim is checkable, not decorative.

## Run it (Windows, one click)

1. Extract this folder anywhere.
2. Double-click **`run_game.bat`**.

That's the whole install. The launcher handles dependencies by having none to handle: the game is plain HTML/CSS/JS in the `game/` folder, runs in whatever default browser the machine already has, and never touches the network, cookies, or storage. (On any other OS, open `game/index.html` directly.)

If your browser blocks the file for some reason, right-click `game/index.html` → Open with → any browser.

## How to play

You are the new ferryman. Each crossing, the river objects.

- **Oar Strike** — modest damage, *gathers +2 oil*. At **Ebb** tide, +2 damage (you pole off the riverbed).
- **Lantern Flare** — heavy damage, costs 4 oil, and **SEARS** the target (−25% damage dealt).
- **Brace** — blocks 65% of everything this round, gathers +2 oil. The answer to telegraphed attacks.
- **Bail & Bind** — costs 3 oil, repairs the hull.

Two systems to read, both shown before they act:

- **Intents** — every enemy declares its next move under its card. Nothing sucker-punches; it warns you, then it means it.
- **The tide strip** — shows the current round and the next three. Enemy damage is ×0.8 at Ebb, ×1.0 at Slack, **×1.3 at Flood**. Plan Braces and Mends for the Floods.

Delivered passengers each offer a **choice of two boons**; the Shrine mid-river sells upgrades for the toll you've collected. Defeat doesn't end the run — *the river refuses you* (you're the ferryman; your fare was never paid) — you retry the crossing. Keys: **1–4** act, **Tab** switch target, **Enter** continue, **?** help.

A full playthrough is 10–20 minutes.

## What it's demonstrating

**Logic.** The whole game is a pure, deterministic state machine: `Engine.step(state, action) → events[]`, seeded RNG, no hidden state, UI completely separated from rules. The browser UI and the headless test harness drive the *same* `engine.js` file, unmodified — which is what makes the balance numbers below honest.

**Storytelling.** Four passengers with arcs (a soldier who held a bridge nobody remembers, a poet who finishes her last poem on the far shore, twin bell-ringers, and Vassago — a ferryman who skimmed the toll for a century and owes the river a debt it collects in person). Mechanics carry theme: the lantern's glow on the boat *is* your oil gauge; the boss's defeat is resolved by ferrying him across for free.

**Balance, with receipts.** Numbers were tuned by Monte-Carlo simulation against three player models, then frozen. From `BALANCE_REPORT.md` (N=1500 full runs per policy, first-try win rates):

| Policy | Models | Wisp | Eel | Choir | VASSAGO |
|---|---|---|---|---|---|
| `random` | button-masher floor | 100% | 92% | 73% | 29% |
| `greedy` | attack-best, heal-when-low | 100% | 100% | 100% | 74% |
| `planner` | intended play (telegraphs, tide, kill priority) | 100% | 100% | 99% | 85% |

Skill *is* the difficulty curve: the same boss folds intended play ~15% of the time and a button-masher ~71% of the time, across ~9-round fights, with **zero engine anomalies** in every batch. All eight boon-build combinations land between 59–90% on the boss — choices tilt the odds without deciding them. Methodology, build sensitivity, and the formulas being balanced are in `BALANCE_REPORT.md`.

## Verify it yourself

Double-click **`dev/run_tests.bat`** (this part, unlike the game, needs [Node.js](https://nodejs.org)). It runs:

1. a scripted full-playthrough smoke test (the transcript style is in `dev/sample_playthrough.txt`), and
2. the Monte-Carlo table above, live, against the shipped engine.

Other harness modes: `node dev/sim.js smoke [seed]`, `node dev/sim.js mc [N]`, `node dev/sim.js report [N]` (regenerates the balance report). There's also a headless **UI** test, `dev/ui_smoke.js`, which boots the real `index.html` in jsdom and plays through the title, the first fight, and a boon pick by poking the DOM — run `npm install` inside `dev/` first (the only dev dependency, never shipped to the game).

## The math in one breath

Damage is `round(base × modifiers × U(0.88, 1.12))`, floor 1; the player crits (×1.75), enemies never do — threat must be readable to be fair. The economy is oil: Strike and Brace gather it, Flare and Mend spend it, drains attack it. The boss is bounded on both ends — telegraphed Undertows punish never-bracing, and a round-16 enrage punishes turtling. Every tunable number lives in one place, `game/js/data.js`; change one and re-run the sim.

## File map

```
FerrymansDue/
├── run_game.bat            ← double-click to play
├── README.md               ← you are here
├── BALANCE_REPORT.md       ← generated by the sim; the receipts
├── game/                   ← the entire game; zero dependencies
│   ├── index.html
│   ├── css/style.css
│   └── js/
│       ├── rng.js          seeded RNG (mulberry32)
│       ├── data.js         ALL tunable numbers + every word of story
│       ├── engine.js       pure rules state machine (browser + Node)
│       └── ui.js           rendering, event playback, input — no rules
└── dev/                    ← test harness (Node; not needed to play)
    ├── run_tests.bat       ← double-click to verify balance
    ├── sim.js              policies + Monte-Carlo + report generator
    ├── sweep.js            parameter-sweep tool used during tuning
    ├── ui_smoke.js         headless DOM playthrough test (jsdom)
    └── sample_playthrough.txt
```

---

*Somewhere behind you, on a jetty, somebody new is waiting with exact change.*

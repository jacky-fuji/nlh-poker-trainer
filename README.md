# NLH Poker Trainer

A GTO-based No-Limit Hold'em **cash game** trainer that runs as a **Progressive Web App (PWA)** and works **fully offline** after the first visit.

Built for live low-stakes cash games (**$1/$3 and $2/$5**, 100BB effective stacks). Mobile-first, portrait layout, designed for quick, repetitive drilling.

## Features

- **RFI (Raise First In) trainer** — 6-max and 9-max. You are shown a position, a hand, the table state (oval table, seats, stacks, dealer button, action history), and you choose an action: Fold / Call (limp) / Raise / All-in. Raise sizing is chosen in a second step.
- **GTO frequency feedback** — After each answer, the app shows the solver-chart frequency for every action (e.g. `87o` on the Button = Raise 22% / Fold 78%), plus a spot-specific explanation built from the actual facts of the spot: players remaining, the hand's properties (suited vs. offsuit, domination, the same hand one seat earlier, etc.), and the chip math (steal break-even fold rate, pot odds, SPR). No generic boilerplate.
- **Inline range chart** — Under the feedback, a collapsible 13x13 range grid highlights exactly where your hand sits in the opening range for that position, without leaving the question screen.
- **Flop drills** — Pot-odds and bet-sizing spots. Every player's action before you is shown explicitly on the table and in an action-history line; the pot, the amount to call, and the required equity are all recomputed from that history.
- **Range viewer & editor** — Full 13x13 charts per position. Tap a cell to cycle its frequency (0% → 50% → 100%) and save your own adjustments; edits are reflected in the trainer.
- **Learn tab** — Position concepts, live-game open sizing (at $1/$3 live, 2–2.5BB opens get called too often; 3BB+ is the practical standard), playing against limpers / isolation raises, and the postflop sizing framework (25% / 33% / 66% / 80% / 120% pot).
- **Score tracking** — Per-position accuracy and a review mode for missed hands (session scope in the current version).

## Data sources & assumptions

Frequencies are **not** invented or smoothed by a hand-strength model. They are taken verbatim from published solver charts, with one primary source per format, used consistently:

| Format | Primary source | Assumptions |
| --- | --- | --- |
| 6-max RFI | Sharkling solver charts (100BB cash) | 100BB, 2.5BB open |
| 9-max RFI | PokerMadman published full-ring charts | 100BB, pure strategies |

Cross-checks: GTO Mentor's published 100BB 6-max charts (some borderline frequencies differ — e.g. Button `87o` is 10% there vs. 22% in the primary source; the app follows the primary source and documents the difference in-app).

Published open rates reproduced exactly by the embedded data:

- 6-max: UTG 16.6% / MP 21.5% / CO 29.6% / BTN 49.3% / SB 40.6%
- 9-max: UTG 11.0% / UTG+1 12.4% / LJ 19.5% / BTN 44.8% (etc.)

Out of scope for now (no reliable published frequency data, so they were removed rather than fabricated): heads-up preflop, vs-open (3-bet / call / fold) frequencies. Flop drills use pot-odds arithmetic, not invented solver frequencies.

See [docs/SOURCES.md](docs/SOURCES.md) for details.

## PWA / offline

- `manifest.webmanifest` — installable, standalone, portrait.
- `sw.js` — cache-first service worker for the app shell (`index.html`, manifest, icon). All range data is embedded in `index.html`; the app makes **zero network requests** at runtime, so it works in airplane mode.
- Scores and range edits are stored client-side only. No account, no backend.

## Running locally

Any static file server works:

```bash
# Python
python3 -m http.server 8000
# then open http://localhost:8000/

# or Node
npx serve .
```

> Note: Service workers require `https://` or `http://localhost`. Opening the file via `file://` runs the app but disables the service worker.

## Deployment

Host the repository root on any static host (e.g. GitHub Pages: Settings → Pages → deploy from `main`, root). No build step.

## Verification

The scenario engine and range data are verified programmatically (assertion-based, not eyeballing):

- All 169 hand classes × all positions checked against the source charts (combo-weighted: pair = 6, suited = 4, offsuit = 12, mixed hands frequency-weighted).
- Flop spots: action order, players remaining, pot = starting pot + all bets/calls, required equity = call / (pot + call), no duplicate cards, board size vs. street.
- Generated-scenario simulation (RFI and flop) for invariant violations.

See [docs/VERIFICATION.md](docs/VERIFICATION.md) for the latest results.

## Project status / roadmap

MVP. Known limitations and next steps:

- Heads-up and vs-open drills (blocked on trustworthy published frequency data).
- Persistent (cross-session) score storage.
- Turn/river drills with the same action-history rigor as the flop module.

## Disclaimer

Training tool only. Preflop charts describe solver output for one specific set of assumptions (stack depth, rake, open size, opponent model); they are a baseline to study, not a guarantee of results in any particular game.

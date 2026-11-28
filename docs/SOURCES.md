# Data Sources & Assumptions

## Principle

Each built-in RFI raise frequency comes from the chart cited for its table
format. Where published charts disagree, the differences are documented below.
The flop drills use specified hands and calculate showdown equity by enumerating
the remaining cards. The [verification report](VERIFICATION.md) describes the
selection of boards and the independent checks on their answers.

## Primary sources

### 6-max RFI — Sharkling solver charts
- Game: No-Limit Hold'em cash, 100BB effective, 6-max.
- The five position pages identify the stack depth and game format. The
  trainer uses 2.5BB opens outside the blinds and 3BB in the SB as a
  sizing exercise. The pages do not specify the solve's exact raise size
  or rake schedule.
- Frequencies are published per hand class, including mixed strategies
  (e.g. Button `87o` = raise 0.22, `98o` = 0.36, `J9o` = 0.50).
- Reproduced open rates: UTG 16.6%, MP (HJ) 21.5%, CO 29.6%,
  BTN 49.3%, SB 40.6%.
- The SB chart gives raise frequencies. Its remaining probability covers
  limping and folding together. The trainer grades that combined choice.
  [UTG](https://sharkling.io/preflop-poker-charts/utg) · [MP](https://sharkling.io/preflop-poker-charts/mp) · [CO](https://sharkling.io/preflop-poker-charts/co) · [BTN](https://sharkling.io/preflop-poker-charts/btn) · [SB](https://sharkling.io/preflop-poker-charts/sb)

### 9-max RFI — PokerMadman published full-ring charts
- Game: No-Limit Hold'em cash, 100BB effective, 9-max (full ring).
- Pure strategies (each hand class is 100% raise or 100% fold).
- Reproduced open rates: UTG 11.0%, UTG+1 12.4%, UTG+2 16.4%,
  LJ 19.5%, HJ 24.6%, CO 30.6%, BTN 44.8%, SB 40.0%.
- In the app, MP corresponds to UTG+2 and MP+1 to LJ on this chart.
  [PokerMadman starting hands chart](https://pokermadman.com/poker-starting-hands-chart)

## Cross-check sources

- GTO Mentor, "RFI Poker: Raise-First-In Ranges by Position" —
  published 100BB 6-max charts. Mostly agrees with the primary source;
  notable difference: Button `87o` raise frequency is 10% (vs. 22%
  primary). Early positions are pure strategies there as well; mixing
  appears mainly on BTN and SB.
- PokerSkill / GTO Ranges+ — Button chart: always-raise 33.0% plus
  10.3% mixed, total 43.3%.
- DeepFold RFI guide — solver data for NL50 (2.5x opens) and NL200
  (3x opens); Button opens ~41% in both.
- PreflopWizard 9-max charts — UTG 9–12%, CO 25–28%, BTN 44–48%,
  consistent with the 9-max primary source.
- GTO Wizard solution notes — rake/structure assumptions for their
  6-max and 9-max 100BB cash solutions (NL50 rake 5%, 4BB cap).

## Live-game adjustments (documented, not baked into frequencies)

- At live $1/$3 and $2/$5, tables are limp-heavy and a 2–2.5BB open is
  called too widely to thin the field. The app teaches 3BB+ (e.g.
  $12–$15 at $1/$3) as the practical open size, and isolation raises
  against limpers, in the Learn tab. The RFI frequencies themselves
  come directly from the chosen format's published table.
- Users can edit any cell of any range (0% / 50% / 100%) to adapt the
  charts to their own game; edits are theirs, not presented as GTO.

## Out of scope (no trustworthy published frequencies found)

- Heads-up preflop ranges.
- Vs-open (call / 3-bet / fold) and vs-3-bet frequencies.
- Postflop solver frequencies. The call-or-fold drills give the opponents'
  hands and assume everyone checks through the river after a call, with
  zero rake. EQT is the average pot share across all legal runouts.
  Calling costs `C` to play for a final pot of `P + C`, where `P`
  already includes the bet and other calls. Required equity is
  `C / (P + C)` and call EV relative to folding is `EQT × (P + C) − C`.
  Bet-sizing questions use explicit instructional targets. An optimal
  betting strategy against ranges would need a separate model.

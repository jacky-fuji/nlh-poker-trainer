# Data Sources & Assumptions

## Principle

Each built-in RFI raise frequency comes from the chart cited for its table
format. Where published charts disagree, the differences are documented below.
The original flop drills enumerate showdowns against specified hands. The BTN
and BB comparison drills solve a heads-up game with the explicit ranges below.
The verification report documents both calculations. [Verification](VERIFICATION.md)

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

## Postflop assumptions

- The original call/fold drills specify opponents' hands and check down after
  a call. With zero rake, calling `C` to play for a final pot of `P + C`
  requires `C / (P + C)` equity. Here `P` includes all money committed before
  the hero's call. Call EV relative to folding is `EQT × (P + C) − C`.
- The **BTN vs BB** comparison starts with 12BB in the pot. Only those two
  seats remain from either table format, with 12, 48 or 96BB behind each.
  The practice ranges specify exact hands and relative weights per seat.
  Known cards and overlapping hands are removed. Observed actions update
  the conditional opponent range. These illustrative priors are supplied with
  each drill. The original 100BB RFI charts are a separate data source.
- BB can check or move all-in. After a check BTN can check back or move
  all-in. A player facing a shove can fold or call. Two checks or a called
  shove run out all remaining cards with zero rake. The equilibrium and EVs
  apply to these ranges, stack sizes and choices. Switching seats may also
  change the range and observed action history.
  [Game, ranges and solver](../scripts/generate-position-solutions.py)
- The **unequal-stack** exercises give any equity inputs explicitly. Chips
  from folded hands remain in contested pots. Each layer has its own eligible
  seats and any unmatched excess is returned. The expected share from a call
  is summed separately over the pots the hero can win.
  [Exercises and chip accounting](../stack-drills.js)

Heads-up preflop, vs-open and vs-3-bet chart frequencies are outside the current bank.

## Free play reference games

The table is a six-player, 100BB cash game with 0.5/1BB blinds and zero rake. Each hand resets all six stacks to 100BB, with the button moving clockwise and profits carried on the session ledger. The CPU profiles vary their entering ranges, calls, bluffing, sizing and slow-playing. Their decisions use their own two cards, public actions and sampled hypothetical holdings. Their private cards and the runout never enter a hero decision assessment.

**Preflop.** The reviewer uses the original 6-max Sharkling RFI chart above when action folds to the hero. The app's reference open is 2.5BB outside the blinds and 3BB in the SB. The reference supplies frequencies, including SB's combined non-raise frequency. It does not publish action EVs, the exact rake or its exact sizing tree. Because the publisher does not identify the solver's open size, the reviewer compares the *decision* to raise at any ordinary open size up to 6BB and never grades the size itself; a jam-like open stays outside the comparison so a 100% cell never reads as endorsing a 100BB jam. Review labels state which actual choices can be compared.

**BTN versus BB flop.** All players start at 100BB. BTN opens to 2.5BB, BB alone calls and checks the flop, with 5.5BB in the pot. BTN checks or bets 2BB. BB folds or calls, then both players check down. The priors use the original BTN opening weights, and an illustrative BB range weighted uniformly within the following classes.

`22–JJ, A2s–AQs, K5s+, Q7s+, J7s+, T7s+, 97s+, 86s+, 75s+, 64s+, 54s, A8o–AQo, KTo+, QTo+, JTo, T9o, 98o`

The ranks A72, K94, Q83, J74, T62, 987, AK5, QJ4, T95, 876, 654 and K83 are each solved in all five distinct suit patterns. They cover 768 physical flops. For each non-overlapping pair of private combinations the generator enumerates all 990 turn/river outcomes and splits ties. It solves the two-player zero-sum game using linear programming, then checks both players' independent best responses against the rounded frequency table. All EVs use the moment of the decision as the origin. Scores use a 0.005BB deadband. Cards outside either player's prior, mismatched sizes, and other boards remain outside this model. Dealing in the actual table is independent of model coverage. [Flop model generator](../scripts/generate-free-play-flops.py)

**BTN versus BB river.** The same six-seat opening and defending priors are used in heads-up single-raised pots where BB checks the river. This model takes the actual board, pot and effective wager. After a check, the available bet is half pot, rounded into playable chips and clipped to legal bounds. When assessing the BB response, the actual observed bet sets the single sizing. The available reply is fold or call. The model removes blocked cards and updates BB's opponent range for the river wager. It does not infer a range from the earlier flop/turn actions, a CPU profile, or any unrevealed card. An offline worker solves this restricted game and computes a best-response gap. An uncertain action comparison stays unranked. [River model and grading tolerance](../free-play-postflop.js)

**Other heads-up rivers.** As an additional board-based reference, both players may hold any two legal cards, with compatible deals weighted equally. This deliberately leaves their preflop and postflop range selection unspecified. The heads-up model uses the actual pot and effective wager. With a single permitted bet and no raises, the first player may check or bet. After a check the second player may check or bet. A defender chooses fold or call. Actual prior investment and folded chips in the pot are respected. Multiway action and ineligible side pots fall outside these assumptions. The review labels this as a uniform-range reference and counts its comparisons separately. [Uniform-range river model](../free-play-river-reference.js)

The review shows the observed player's actual decision, model frequencies and the number of comparable decisions across the session. For RFI and the conditional models, differing CPU tendencies, realized winnings and a single low-frequency but supported move do not establish a mistake. Multiway play, unmatched betting lines and turn decisions can still be replayed in full.

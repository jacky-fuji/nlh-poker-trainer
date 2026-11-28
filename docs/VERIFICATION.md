# Verification

Assertion-based checks (Node), run against the exact data and logic
embedded in `index.html`. Last run: 2026-11-28.

## Internal audit — 2,144 assertions, 0 failures

- **Range data**: all 169 hand classes × all positions compared against
  the source charts; combo-weighted open rates match the published
  values (tolerance 0.15–0.2 pt). Spot values confirmed, e.g. BTN
  `87o` = 22%, `87s` = 100%.
- **Grid geometry**: suited hands above the diagonal, offsuit below,
  pairs on the diagonal; inline-range highlight lands on the correct
  cell.
- **Flop spots (all 8)**: postflop action order; every player before
  the hero has a determined action; players remaining = seats still in;
  pot = starting pot + all bets/calls; required equity formula;
  no duplicate cards; board size matches the street; estimated equity
  is consistent with the recommended action.
- **Scenario simulation**: 240 generated RFI scenarios (hero is never
  the BB in RFI mode; effective stack = 100BB) and 240 generated flop
  stack scenarios (effective stack = displayed value).
- **Static checks**: flop choices are %-denominated only, preflop
  choices BB-denominated only; the "your pick" marker appears only on
  the row the user actually selected; $/BB conversion ($1/$3 = 3,
  $2/$5 = 5); seat coordinates for 6-max and 9-max for every hero
  position stay in bounds with >= 52px seat spacing.

One inconsistency found during the audit (a flop explanation missing
the current-pot figure) was fixed and the full suite re-run green.

## Independent verification

A second, independent pass (separate agents, read-only) re-checks:

1. Math & scenario consistency (pot odds, action order, pot totals).
2. Range data vs. the published sources on the web.

### Result 2 — Range data vs. sources (2026-11-28): PASS, 0 failures

- Method: extracted the embedded `SRC_6MAX` / `SRC_9MAX` data and the
  app's own notation parsers from `index.html`, rebuilt the frequency
  tables in Node, and compared them token-by-token against the source
  pages fetched live on 2026-11-28 (Sharkling per-position pages;
  PokerMadman 9-max table). 169 hand classes × 13 positions
  (2,197 cells) compared.
- 6-max open rates computed from the embedded data: UTG 16.64%,
  MP 21.50%, CO 29.64%, BTN 49.30%, SB 40.61% — all within the
  sources' one-decimal rounding (max diff 0.044 pt). Token-level
  frequency mismatches: 0. Spot checks: BTN `87o` = 0.22, `87s` = 1.00.
- 9-max: range-notation strings identical to the source for all
  8 positions; combo counts identical (UTG 146 / UTG+1 164 /
  UTG+2 218 / LJ 258 / HJ 326 / CO 406 / BTN 594 / SB 530).
- No invalid hand keys, no out-of-range frequencies, no duplicates.
- Notes: the 6-max SB source chart is raise-only (limp strategy is a
  separate chart) and the app data notes this; the app's 9-max seat
  names "MP" / "MP+1" correspond to the source's UTG+2 / LJ, as
  documented in-app.

### Result 1 — Math & scenario consistency (2026-11-28): PASS, 0 failures

- Method: extracted the embedded JavaScript from `index.html` and
  executed the app's own functions in Node (vm, with a DOM stub).
  182 assertions, all passing. Generation loops actually run:
  1,200 RFI questions (600 per format), 800 flop questions, 4,000
  stack generations.
- Flop spots (all 8): action sequences are strictly in postflop order
  with every actor before the hero; players remaining = seats still
  in; pot = starting pot + all bets/calls, matching the figures in the
  question and explanation text; required equity = call / (pot + call)
  verified for all action spots — including the previously reported
  multiway spot (A♦9♣3♠, BTN K♦Q♦): BB bet $24 → UTG fold → MP fold
  → CO call $24, current pot $84, required equity 24/(84+24) = 22%.
- RFI generation: the hero is never the BB (0 occurrences in 2,000
  draws × 2 formats); effective stack display (100BB) always matches
  the generated stacks; flop effective stack = min(hero, opponents
  still in) in all 4,000 generations.
- Conversions: $1/$3 = 3, $2/$5 = 5; derived values verified
  (100BB = $300 / $500, 2.5BB = $7.5 / $12.5, 4BB = $12 / $20, etc.).
- No duplicate cards in any spot; board size matches the street
  (flop = 3, turn = 4).

### Known display caveat (not a math error)

In the flush-draw flop spot (8♥5♥2♦, A♥9♥), the "estimated equity
≈35%" bar is equity over two streets (turn + river), while the
required-equity bar (29%) is for a single call. The explanation text
states this explicitly (19% for this street alone; the call relies on
implied odds), but the two bars side by side can be misread as a
direct comparison. Flagged for a future UI clarification.

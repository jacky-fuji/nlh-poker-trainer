# Drill verification

Verified 2026-11-28. The question-count comparison uses `aa18477`, the preceding version on this branch. The original release was `9f247fb`.

## Reproduce

Run from the repository root with Node.js (verified with 24.22.3). These commands work offline with Node's standard library.

```sh
node --test tests/*.test.cjs
node scripts/generate-flop-matchups.cjs --check
node scripts/verify-equity.cjs
```

To repeat the comparison against the current public charts, run
`node scripts/verify-rfi-sources.cjs` with internet access. It reports the
position and hand for each differing percentage and exits with an error if a
source page or chart grid cannot be read.

The tests load the app's scripts in document order with a small DOM adapter. The simulations operate the same controls and answer handlers as a player. They print the seed, number of scored questions and coverage for each condition.

## Question count and repetition

The previous flop bank selected one of eight boards uniformly with replacement. The probability of drawing the same one twice in a row was 1/8. Even after 50 draws, the expected number of different boards was only `8 × (1 − (7/8)^50) ≈ 7.99`.

| Exercise | Different positions/hands or boards | Distinct questions |
| --- | ---: | ---: |
| RFI, 6-max | 5 opening seats × 169 starting-hand classes | 845 |
| RFI, 9-max | 8 opening seats × 169 starting-hand classes | 1,352 |
| Flop call/fold | 148 boards and matchups | 436 (4 original + 144 × 3 prices) |
| Flop sizing | 20 boards | 20 |

The two table formats share the 456 flop questions. All 168 boards have distinct unordered rank triples, so changing only suits or card order cannot increase the count. Stakes and random stacks add no questions to these counts.

The trainer deals flops in blocks of three, shuffling two call/fold exercises and one sizing exercise within each block. Each kind shuffles through its boards and each added matchup cycles through all three bet sizes. In a fresh session the first 60 flops have 60 distinct boards, all 168 boards appear by draw 222, and all 456 exercises appear by draw 666. Mode, table and stakes changes preserve these queues until reload. In the separate RFI coverage mode, tests scored two complete passes for each format (4,394 questions), including mixed-frequency actions. Normal RFI dealing still samples physical card combinations.

## Scored drills

| Format | Mode | $1/$3 | $2/$5 |
| --- | --- | ---: | ---: |
| 6-max | RFI | 500 | 500 |
| 6-max | Flop | 1,332 | 1,332 |
| 9-max | RFI | 500 | 500 |
| 9-max | Flop | 1,332 | 1,332 |

All 7,328 decisions in this matrix produced the expected score. The 5,328 flops comprised 3,552 call/fold and 1,776 sizing decisions. In every format/stakes group, the test submitted both call and fold at every price and tried every legal sizing choice on every sizing board. Submitting an answer twice recorded one result. Together with the two complete RFI coverage passes above, the simulations scored 11,722 questions.

The tests check position and action order, unique cards, stacks, posted blinds, the pot and call amounts against a separate contribution ledger, minimum and pot-sized raises, and the format/hand/stakes restored by RFI miss review. Sizing targets cover the pot after one or two calls, the price for the last caller, chips left, turn SPR and bet budgets. Percentages use the displayed values (33% means 0.33). A bet must be at least 1BB and fit in the stack. Exploratory raises and jams leave the call/fold decision available.

## RFI tables and dealing

On 2026-11-28 we read the 169 displayed hand cells on each of Sharkling's five position pages. For PokerMadman we read the eight expanded hand lists used by its full-ring chart widget. Every raise frequency agreed with the app, covering **845 six-max cells and 1,352 nine-max cells**. The offline tests also compare the decoded percentages to fingerprints taken from these public grids. [Sharkling charts](https://sharkling.io/preflop-poker-charts) · [PokerMadman chart](https://pokermadman.com/poker-starting-hands-chart)

| Format | Combo-weighted raise rate by seat |
| --- | --- |
| 6-max | UTG 16.64%, MP 21.50%, CO 29.64%, BTN 49.30%, SB 40.61% |
| 9-max | UTG 11.01%, UTG+1 12.37%, MP 16.44%, MP+1 19.46%, HJ 24.59%, CO 30.62%, BTN 44.80%, SB 39.97% |

We checked the 169 hand classes by enumerating all 1,326 physical hole-card combinations. A separate shuffle check dealt 66,300 hands using seed 20261128, with 50 expected per combination. Pearson's χ² was 1,339.64 with 1,325 degrees of freedom (p ≈ 0.384). This seed showed no statistically significant departure from uniform dealing at the specified 0.1% level.

## Exact showdown equity and call EV

Each call/fold exercise specifies the live opponents' hole cards. Unknown cards, including mucked cards, are treated as unseen. After a call everyone checks to showdown, all players contest the same pot and rake is zero. Every legal unordered turn/river pair is equally likely. Heads-up there are 45 unseen cards and 990 pairs. With two opponents there are 43 unseen cards and 903 pairs.

| Flop and hero | Opponents | Wins / two-way chops / runouts | EQT | Required equity | Call EV vs fold |
| --- | --- | ---: | ---: | ---: | ---: |
| J♠ T♠ 4♣ · K♠ Q♦ | BB Q♥ J♥ | 427 / 24 / 990 | 44.34% | 28.57% | +3.31 BB |
| 8♥ 5♥ 2♦ · A♥ 9♥ | BB T♣ T♠ | 467 / 0 / 990 | 47.17% | 28.57% | +5.21 BB |
| A♦ 9♣ 3♠ · K♦ Q♦ | BB A♥ J♥, CO 9♠ 8♠ | 67 / 0 / 903 | 7.42% | 22.22% | −5.33 BB |
| T♣ 9♦ 2♠ · J♣ J♦ | BB A♣ T♥ | 790 / 0 / 990 | 79.80% | 30.77% | +19.12 BB |

In the three-way $1/$3 example above, the starting pot is $36, BB bets $24 and CO calls $24. BTN faces $24 with $84 in the pot. Calling makes a $108 pot and requires 24/108 = 22.22% equity. BTN's share is 67/903, so the EV of calling relative to folding is `(67/903) × $108 − $24 = −$15.99`. A pot-sized raise goes to `$24 + $108 = $132`.

The 144 added matchups use 72 heads-up and 72 three-way hands. Within each group there are 18 each of unpaired rainbow, two-tone, monotone and paired boards. The generator deals from the remaining cards with fixed seed `0x464c4f50`, and fills six equity bands per group and texture. Sampling deliberately gives equal weight to different training situations. The per-matchup equity itself is exact.

For each of these 144, the caller faces a quarter-pot, two-thirds-pot or one-and-a-half-pot bet on the same board against the same hand(s). Exactly 48 matchups favor a call at every price, 48 favor folding at every price, and 48 switch. For example, K♣6♠ against 9♣7♣ on A♣6♣4♣ wins 312 of 990 runouts (31.52% EQT, no ties). In a 12BB starting pot the three bets of 3, 8 and 18BB give call EVs of +2.67, +0.82 and −2.87BB respectively.

The generator scores seven cards directly. The independent reference takes the best five of seven for every player on all **140,169 runouts** across 148 matchups (75 heads-up and 73 three-way). All stored wins and two- and three-way splits agree. The reference also checks the precise hole cards assigned to the bettor and caller, all 436 prices at both stakes and both answers, totaling 1,744 grading checks against exact integer pot shares. The evaluator checks include all 2,598,960 five-card hands, 7,462 distinct hand strengths, wheel straights, kickers and split pots. Display values are rounded after grading.

## Corrections from the original version

- The original 20% action threshold rejected 18 chart-supported choices. These included a 4% BTN raise with 84s and the 20% UTG fold with 98s (floating-point subtraction put it just below the threshold). Every positive-frequency action is now accepted. The 6-max SB question uses raise / non-raise because the source does not break out limps and folds. [Sharkling BTN](https://sharkling.io/preflop-poker-charts/btn) · [Sharkling SB](https://sharkling.io/preflop-poker-charts/sb)
- Opening pots and steal break-even rates now use the actual blinds. For an SB raise to 3BB at $2/$5, the incremental risk is $13 against a $7 pot. The pure steal breaks even versus folding if BB folds 65% of the time, assuming the additional investment is lost whenever BB continues.
- Flop cash amounts scale together from BB, preserving the pot price and start-of-street SPR at both stakes. Pot-sized raise totals include callers' chips.
- Previously the flush-draw exercise presented the chance to make a flush as estimated equity. Its checkdown EV now uses the full showdown outcome against the specified opponent. Raise/jam previews and bet-sizing targets have distinct purposes. Sizing questions accept every offered amount that satisfies their stated plan.
- Mistake history retains the RFI format, stakes, hand and answer-time raise frequency. Replaying a mistake restores its table context and applies the current range edits.

## Hint settings and offline use

All 27 combinations of the three display settings were checked before and after answering. Switching a setting preserves the current hand and score. Tests also cover stored and corrupted preferences, denied storage access, and clearing stale numbers when changing to RFI or a checked-to sizing spot.

Chromium tests checked controls at widths of 320, 375 and 768 pixels. Through real DOM handlers they completed 1,332 flop decisions and both full RFI coverage passes, checking rendered cards, seats, values and feedback. The service worker upgraded from v2 to v3 with a warm HTTP cache. After a fresh install, a new tab opened offline with all 456 questions available. A deliberately failed initial matchup download left the 24 inline questions playable and successful reload restored the full bank.

## Remaining training questions

- The flop EVs describe specified opposing hands. To train play against unknown hands, a next step is to supply explicit weighted opponent ranges, account for card removal and compare call EV across those ranges. Future betting or rake would also change the EV model.
- Single-hand RFI grading checks whether the action appears in the chart. A frequency drill could offer repeated mixed spots and compare the player's observed raise rate to the chart with a sample size and interval. That would distinguish always raising BTN 87o from using its published 22% mix.

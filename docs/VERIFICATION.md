# Drill verification

Verified 2026-11-28 against the application code in this branch. The original version used for comparison is `9f247fb`.

## Reproduce

Run from the repository root with Node.js (verified with 24.22.3). Both commands work offline with Node's standard library.

```sh
node --test tests/*.test.cjs
node scripts/verify-equity.cjs
```

To repeat the comparison against the current public charts, run
`node scripts/verify-rfi-sources.cjs` with internet access. It reports the
position and hand for each differing percentage and exits with an error if a
source page or chart grid cannot be read.

The tests execute the inline scripts from `index.html` with a small DOM adapter. The simulations operate the same controls and answer handlers as a player. They print the seed, number of scored questions and coverage for each condition.

## Scored drills

| Format | Mode | $1/$3 | $2/$5 |
| --- | --- | ---: | ---: |
| 6-max | RFI | 500 | 500 |
| 6-max | Flop | 500 | 500 |
| 9-max | RFI | 500 | 500 |
| 9-max | Flop | 500 | 500 |

All 4,000 decisions produced the expected score. A second submission of each answer left the score unchanged. Each table covered all eligible opening seats and each flop group covered all eight templates. The 2,000 flop draws contained 1,019 call/fold decisions and 981 sizing decisions. Both formats share the same eight boards. The simulation exercises the question bank, including repeated boards and newly generated stacks.

The tests check position and action order, unique cards, stacks, posted blinds, the pot and call amounts against a separate contribution ledger, minimum and pot-sized raises, accepted sizes and the format/hand/stakes restored by RFI miss review. Exploratory raises and jams leave the call/fold decision available.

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

For example, in the three-way $1/$3 hand, the starting pot is $36, BB bets $24 and CO calls $24. BTN faces $24 with $84 in the pot. Calling makes a $108 pot and requires 24/108 = 22.22% equity. BTN's share is 67/903, so the EV of calling relative to folding is `(67/903) × $108 − $24 = −$15.99`. A pot-sized raise goes to `$24 + $108 = $132`.

The reference evaluator takes the best five of seven cards for every player on all **3,873 runouts**. Its checks cover all 2,598,960 possible five-card hands, all 7,462 distinct hand strengths, wheel straights, kickers and two- and three-way splits. The percentage and dollar fields in the UI are rounded only for display.

## Corrections from the original version

- The original 20% action threshold rejected 18 chart-supported choices. These included a 4% BTN raise with 84s and the 20% UTG fold with 98s (floating-point subtraction put it just below the threshold). Every positive-frequency action is now accepted. The 6-max SB question uses raise / non-raise because the source does not break out limps and folds. [Sharkling BTN](https://sharkling.io/preflop-poker-charts/btn) · [Sharkling SB](https://sharkling.io/preflop-poker-charts/sb)
- Opening pots and steal break-even rates now use the actual blinds. For an SB raise to 3BB at $2/$5, the incremental risk is $13 against a $7 pot. The pure steal breaks even versus folding if BB folds 65% of the time, assuming the additional investment is lost whenever BB continues.
- Flop cash amounts now scale together from BB, preserving the pot price and start-of-street SPR at both stakes. Pot-sized raise totals include callers' chips. All eight templates are flops.
- Previously the flush-draw exercise presented the chance to make a flush as estimated equity. Its checkdown EV now uses the full showdown outcome against the specified opponent. Raise/jam previews and bet-sizing targets have distinct purposes. Sizing questions accept every offered amount that satisfies their stated plan.
- Mistake history retains the RFI format, stakes, hand and answer-time raise frequency. Replaying a mistake restores its table context and applies the current range edits.

## Hint settings and offline use

All 27 combinations of the three display settings were checked before and after answering. Switching a setting preserves the current hand and score. Tests also cover stored and corrupted preferences, denied storage access, and clearing stale numbers when changing to RFI or a checked-to sizing spot.

A Chromium 156 smoke test exercised the controls at widths of 320, 375 and 768 pixels and drove a multiway call/fold hand, raise and jam previews, a stake change and a sizing answer. It upgraded the original service worker with the old HTML still fresh in the HTTP cache, reloaded offline, restored the hint choices and graded another hand.

## Remaining training questions

- The flop EVs describe four fixed matchups. To train play against unknown hands, a next step is to supply explicit weighted opponent ranges, account for card removal and compare call EV across those ranges. Future betting or rake would also change the EV model.
- Single-hand RFI grading checks whether the action appears in the chart. A frequency drill could offer repeated mixed spots and compare the player's observed raise rate to the chart with a sample size and interval. That would distinguish always raising BTN 87o from using its published 22% mix.

# Drill verification

Verified 2026-11-28. The comparison drills extend release `58e6257`. The earlier eight-board flop bank was in `aa18477`.

## Reproduce

Run from the repository root with Node.js (verified with 24.22.3). These commands work offline with Node's standard library.

```sh
node --test tests/*.test.cjs
node scripts/generate-flop-matchups.cjs --check
node scripts/verify-equity.cjs
node scripts/verify-position-solutions.cjs
```

To repeat the comparison against the current public charts, run
`node scripts/verify-rfi-sources.cjs` with internet access. It reports the
position and hand for each differing percentage and exits with an error if a
source page or chart grid cannot be read.

The tests load the app's scripts in document order with a small DOM adapter. The simulations operate the same controls and answer handlers as a player. They print the seed, number of scored questions and coverage for each condition.

## BTN vs BB and unequal-stack comparisons

The BTN vs BB game starts with 12BB in the pot. The two seats have equal stacks behind, set to 12, 48 or 96BB. BB can check or shove. BTN can check back or shove after a check. Each player facing a shove can fold or call. A check-back or called shove leads directly to a showdown. Each seat begins with 18 explicitly weighted two-card combinations before the board is dealt. The two practice ranges overlap and are given in full in the app. A seat comparison changes both the player's range and the observed action history.

The generator constructs a linear program for each of six boards at all three depths. It computes the compatible private deals from the product of the two range weights and removes card collisions. The posterior range at each decision includes the frequency with which each possible opponent hand took the observed actions. Practice cycles through the eligible decisions so even rare hands receive an exercise. The frequencies shown after answering describe play at that specific decision. The checked-in solutions can be reproduced with `python3 scripts/generate-position-solutions.py --check` (Python 3.12, NumPy 2.3.5, SciPy 1.17.0). Players receive these data with the installed app.

| Independent check | Result |
| --- | --- |
| Compatible BB and BTN private-hand pairs | 1,406 across the six boards, with 131 overlapping pairs excluded |
| Unordered turn and river runouts | All 1,391,940 checked with a separate best-five-of-seven evaluator, including 40,635 splits |
| Hand, public decision and depth | 999 reachable, 147 with zero reach excluded from practice |
| Grading | 128 decisions tied within 0.000001 starting pots, including 118 mixed strategies. Both actions receive credit for a tie. |
| Gain from each seat independently switching to its best response | The largest sum across the 18 games was below 0.000000000001 BB. Best responses use only the player's own cards and public history. |
| Sensitivity to the training variables | 84 board/hand/decision combinations have a strict change of best action across at least two depths. In 34 board/hand/depth comparisons the two seats have different strict best actions in corresponding situations. |

For example, on A♠7♦2♣ with BTN holding A♦5♦ after a BB check, the check/shove EVs at SPR 1 are +10.55/+12.39BB. At SPR 8 they are +10.39/+8.48BB. These figures include the player's expected share of the existing 12BB pot and apply to the specified betting tree.

The unequal-stack drills contain 12 pairs of questions with one starting stack changed in each pair. The reference tests account for contributions a chip at a time and compare 1,960 ledgers to the app's pot layers and refunds. They also check every displayed numeric answer against independently worked examples. With 35% equity and a starting pot of 20BB, calling a 20BB shove gives +1BB and calling an 80BB shove gives −17BB. One three-way example has distinct main- and side-pot equities and changes from +2BB to −6BB.

Across both table formats the tests submit both actions on every eligible BTN/BB decision (3,996 answers) and every offered answer on the stack problems (192 answers). Related-hand navigation, duplicate submissions, hidden actions and the three hint timings also have regression tests.

## Question count and repetition

The previous flop bank selected one of eight boards uniformly with replacement. The probability of drawing the same one twice in a row was 1/8. Even after 50 draws, the expected number of different boards was only `8 × (1 − (7/8)^50) ≈ 7.99`.

| Exercise | Different positions/hands or boards | Distinct questions |
| --- | ---: | ---: |
| RFI, 6-max | 5 opening seats × 169 starting-hand classes | 845 |
| RFI, 9-max | 8 opening seats × 169 starting-hand classes | 1,352 |
| Flop call/fold | 148 boards and matchups | 436 (4 original + 144 × 3 prices) |
| Flop sizing | 20 boards | 20 |

The two table formats share the 456 flop questions. All 168 boards have distinct unordered rank triples, so changing only suits or card order cannot increase the count. Random stack displays add no questions to these counts.

The trainer deals flops in blocks of three, shuffling two call/fold exercises and one sizing exercise within each block. Each kind shuffles through its boards and each added matchup cycles through all three bet sizes. In a fresh session the first 60 flops have 60 distinct boards, all 168 boards appear by draw 222, and all 456 exercises appear by draw 666. Mode and table changes preserve these queues until reload. In the separate RFI coverage mode, tests scored two complete passes for each format (4,394 questions), including mixed-frequency actions. Normal RFI dealing samples physical card combinations.

## Scored drills

| Format | Normal RFI | Flop | Full RFI cycles | Comparison drills |
| --- | ---: | ---: | ---: | ---: |
| 6-max | 1,000 | 1,332 | 1,690 | 2,094 |
| 9-max | 1,000 | 1,332 | 2,704 | 2,094 |

All 13,246 decisions in this matrix produced the expected score, with blinds fixed at 0.5BB and 1BB. The 2,664 regular flops comprised 1,776 call/fold and 888 sizing decisions. Each format exercised both answers at all 436 prices and all legal sizing choices at all 20 sizing boards. Submitting an answer twice recorded one result.

The tests check position and action order, unique cards, stacks, posted blinds, the pot and call amounts against a separate contribution ledger, minimum and pot-sized raises, and the format and hand restored by RFI miss review. Sizing targets cover the pot after one or two calls, the price for the last caller, chips left, turn SPR and bet budgets. Percentages use the displayed values (33% means 0.33). A bet must be at least 1BB and fit in the stack. Exploratory raises and jams leave the call/fold decision available.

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

In the three-way example above, the starting pot is 12BB, BB bets 8BB and CO calls 8BB. BTN faces 8BB with 28BB in the pot. Calling makes a 36BB pot and requires 8/36 = 22.22% equity. BTN's share is 67/903, so the EV of calling relative to folding is `(67/903) × 36 − 8 ≈ −5.33BB`. A pot-sized raise goes to `8 + 36 = 44BB`.

The 144 added matchups use 72 heads-up and 72 three-way hands. Within each group there are 18 each of unpaired rainbow, two-tone, monotone and paired boards. The generator deals from the remaining cards with fixed seed `0x464c4f50`, and fills six equity bands per group and texture. Sampling deliberately gives equal weight to different training situations. The per-matchup equity itself is exact.

For each of these 144, the caller faces a quarter-pot, two-thirds-pot or one-and-a-half-pot bet on the same board against the same hand(s). Exactly 48 matchups favor a call at every price, 48 favor folding at every price, and 48 switch. For example, K♣6♠ against 9♣7♣ on A♣6♣4♣ wins 312 of 990 runouts (31.52% EQT, no ties). In a 12BB starting pot the three bets of 3, 8 and 18BB give call EVs of +2.67, +0.82 and −2.87BB respectively.

The generator scores seven cards directly. The independent reference takes the best five of seven for every player on all **140,169 runouts** across 148 matchups (75 heads-up and 73 three-way). All stored wins and two- and three-way splits agree. The reference also checks the precise hole cards assigned to the bettor and caller, both answers at all 436 prices, and the resulting 872 grades against exact integer pot shares. The evaluator checks include all 2,598,960 five-card hands, 7,462 distinct hand strengths, wheel straights, kickers and split pots. Display values are rounded after grading.

## Corrections from the original version

- The original 20% action threshold rejected 18 chart-supported choices. These included a 4% BTN raise with 84s and the 20% UTG fold with 98s (floating-point subtraction put it just below the threshold). Every positive-frequency action is now accepted. The 6-max SB question uses raise / non-raise because the source does not break out limps and folds. [Sharkling BTN](https://sharkling.io/preflop-poker-charts/btn) · [Sharkling SB](https://sharkling.io/preflop-poker-charts/sb)
- Opening pots and steal break-even rates use the posted blinds. For an SB raise to 3BB, the incremental risk is 2.5BB against a 1.5BB pot. The pure steal breaks even versus folding if BB folds 62.5% of the time, assuming the additional investment is lost whenever BB continues.
- Flop amounts and EVs use BB throughout. Pot-sized raise totals include callers' chips.
- Previously the flush-draw exercise presented the chance to make a flush as estimated equity. Its checkdown EV now uses the full showdown outcome against the specified opponent. Raise/jam previews and bet-sizing targets have distinct purposes. Sizing questions accept every offered amount that satisfies their stated plan.
- Mistake history retains the RFI format, hand and answer-time raise frequency. Replaying a mistake restores its table context and applies the current range edits.

## Hint settings and offline use

All 27 combinations of the three display settings were checked before and after answering. Switching a setting preserves the current hand and score. Tests also cover stored and corrupted preferences, denied storage access, and clearing stale numbers when changing to RFI or a checked-to sizing spot.

### Portrait practice

Run `node scripts/verify-mobile-layout.cjs` with Playwright and Chromium. It measures from the top of the viewport to the bottom of the last enabled answer with the default disclosures closed. It tests both formats, every RFI opening seat with a pair, suited and offsuit hand, both dealing modes and the second-step raise amounts. It renders all 436 call/fold prices, all 20 sizing boards, all 999 reachable BTN/BB decisions and all 24 stack questions.

At 320×568, 375×667 and 390×844 CSS pixels, the table and mode selectors share a row and primary answer targets are at least 44×44. At the smallest viewport, the lowest answer ended 523px from the top, leaving 45px below it. For a six-max BTN holding A♠K♠ at 375×667, the answer row moved from 1,692px in `69be404` to 457px. The checks also cover horizontal overflow, table labels, cards, keyboard access and score updates. Going back from the RFI raise amounts restores the same unscored hand. Opening an explanation or a range chart uses the scrollable space below the question.

### Offline launch and updates

Use `node scripts/verify-pwa.cjs` with Playwright, Chromium and Git history containing `58e6257` (v3), `69be404` (v4), `1c986cf` (v5) and `1f734eb` (v6). It serves the app under the GitHub Pages project path with a real service worker and persistent browser profiles. Each older version remains playable after an interrupted update. A successful retry installs the complete v7 shell at the same manifest ID. The test also interrupts each of the new analysis downloads separately and verifies that retry restores it.

Run `node scripts/verify-pwa.cjs --installed` on Linux to include OS installation. Chromium 156 cold-launches both a fresh v7 installation and a v6 installation upgraded in place. Each runs in standalone display mode with networking disabled and the server unavailable. The harness verifies that all practice banks still score answers and that the upgraded installation retains its original score and RFI review cards.

### Saved scores

The unit tests reopen the trainer with the same local storage and compare totals, accuracy, streaks, position rows and the most recent RFI mistakes. They cover malformed scores, blocked storage, retrying after a failed write and clearing scores independently of hint settings.

The Chromium checks save two answers from separate tabs, reload, and compare the scores and the exact RFI cards available for review. With `--installed`, the same profile opens those saved scores in the standalone PWA after shutting down the browser and server. Confirming a reset clears the saved counts and history.

### Practice analysis

The independent reference retains individual answers, then filters and sums them for comparison with the app's rolling totals. It checks 10,023 seeded RFI decisions across both formats and all three dealing modes, and 1,202 flop call/fold decisions. It compares the per-position and per-hand counts, each category's opportunities, expected mixed raises, the two directions of EV loss and the hands returned for review. A separate check fills every possible RFI cell, confirms that repeated answers reuse those cells and restores the full saved record.

A range miss is a raise with a 0% opening frequency or declining a 100% raise. Limp and all-in errors have their own category when offered. Mixed frequency compares accepted decisions against the sum of their answer-time chart frequencies. With at least 20 such answers, Hoeffding's inequality supplies a conservative 95% reference range under independent chart-frequency play. Flop EV loss compares a chosen call or fold to the better of those two actions under the stated checkdown model. Fold has EV zero.

The portrait browser checks open BTN and its 169-cell hand map with real controls, check chart answers and EV display, change both filters and launch a targeted review. A correct replay adds one result to review without changing the original dealing mode's sample. The in-place PWA test also launches targeted review with the server stopped. Older saved scores and recent misses remain available, and analysis counts only answers with the required context.

## Remaining training questions

- The new comparison game models hidden hands and weighted ranges on the flop. Smaller bet sizes, turn/river decisions and rake would require new solutions for the extended game.
- A dedicated mixed-frequency drill could repeat the same position and hand enough times for a hand-specific frequency comparison. The current analysis uses the mixed decisions from ordinary practice.

## Six-seat free play

The free-play and training tabs use separate entry points and storage. Reference comparisons use the hero's public decision-time snapshot. Full-deck seeds and histories are used to reconstruct the table, while a CPU or a reviewer receives only information visible to that seat.

| Check | Method |
| --- | --- |
| Hand evaluator | Enumerate all 2,598,960 five-card hands, reproduce 7,462 equivalence classes and compare sampled six- and seven-card hands with a separate best-five evaluator. |
| Rules and payouts | Play 10,000 seeded hands with mixed stacks. Reconstruct each public betting ledger and check 128,965 legal decisions, chip conservation and identical replay. The sample contains 8,668 showdowns, 4,210 hands with side pots, 533 split pots and 4,644 refunds. Test short raises, reopening and odd chips separately. |
| CPU play | Give each CPU only its acting-seat observation. Fixed-seed matched situations check that loose aggression, calling and trapping give distinct action frequencies. Whole games validate that the resulting decisions are legal. |
| RFI review | Replay all 169 classes at each of five opening seats with both an open and a fold (1,690 finished hands). Check SB non-raises, unsupported sizes, mixed strategies and absence of an RFI EV. |
| Flop reference | Regenerate 60 suit-canonical model solutions. Verify 57,320 private-hand decision rows, all 768 physical flops in scope and 9,216 seat/order lookups. Independently enumerate complete turn/rivers and ties against opponent ranges for a matched BTN and BB hand. |
| River reference | Compare public-range calculations and action EVs with direct compatible private-pair enumeration. Verify blockers, effective bet, split pots and numerical grading limits. |
| Storage | Use two browser tabs racing to start one session and edit a bookmark. Abort a payout transaction after the session write. Verify every hand, balance and bookmark remains at the previous commit and that retry pays out exactly once. |
| Phone and offline | Use portrait Chromium and a separately installed standalone PWA. Stop the HTTP server, restart the app mid-hand, compare the resumed table with the previous commit, play 100 hands through the visible buttons, and reconcile the review with its persisted history. |

The code for the mathematical checks and the permanent browser scenarios is included in the repository. [Engine tests](../tests/free-play-engine.test.cjs) · [CPU tests](../tests/free-play-bots.test.cjs) · [Flop reference tests](../tests/free-play-flop-reference.test.cjs) · [River reference tests](../tests/free-play-postflop.test.cjs) · [Free play browser verification](../scripts/verify-free-play.cjs)

The neutral river solver was compared to a separate dense traversal of all 1,070,190 ordered compatible private-hand pairs, covering all four decision points, fold/call values and best-response gains. Additional tests cover a shared winning board, unmatched covering bets and action sequences excluded by the model. [Independent river test](../tests/free-play-river-reference.test.cjs)

### How often a normally dealt decision can be assessed

A deterministic 4,000-hand six-seat sample uses one standard-profile player in the human seat and the five table CPU profiles elsewhere. The button rotates. The game draws ordinary decks independently of the reference bank. Two fresh Node processes produced identical reports for that policy and seed.

| Hero decision | Decisions | Comparisons |
| --- | ---: | ---: |
| Preflop | 4,044 | 1,856 original RFI chart |
| Flop | 1,254 | 0 |
| Turn | 1,078 | 0 |
| River | 897 | 198 |
| All streets | 7,273 | 2,054 (28.24%) |

Eight flop decisions reached the specified betting line. None also matched a solved board. The river returned frequencies and EVs for 593 decisions. Of these, 198 choices could be compared, 232 were within the model's numerical uncertainty and 163 took an action or size outside its tree. Four of the 198 comparisons used the BTN/BB model and 194 used the separately labeled uniform-range model. In total 1,993 hands contained a comparable decision and 195 contained a postflop action with a numerical EV comparison. All hands can be replayed. [Reproduce the sample](../scripts/verify-free-play-sample.cjs)

At release, 81 Node tests passed. The installed Chromium run covered v7 to v8 upgrade, a cold standalone launch without the server and a resumed 100-hand session. Touch layouts were exercised at 320×568, 360×640 and 390×844. These browser runs used Linux Chromium with mobile viewports and emulated touch. The release-candidate 100-hand UI run recorded 343 decisions. The 101 running BB balances, stored payouts and replay controls were reconciled after the offline restart. A separate test interrupted a pending review, returned to the session list and rebuilt the review from the same saved hand. Physical Android hardware was not part of this verification.

### Addendum — branch `muse/review-fixes-20261129` (2026-11-29, Muse review fixes)

Changes from an independent review of the free-play update. No reference data,
ranges or solver output were altered.

- **RFI review now grades the raise decision at ordinary open sizes.** The
  reviewer previously compared an open only at exactly 2.5 BB (3 BB in the SB),
  so the common 3 BB open was always "outside the reference size". The chart
  publishes frequencies for the decision to raise and does not identify the
  solver's size, so opens up to the trainer's largest exercise size (6 BB) are
  now compared as raise/fold decisions; the size itself is still never graded,
  and a jam-like open stays outside so a 100% cell never endorses a 100 BB jam.
  On the deterministic 4,000-hand sample above, preflop comparisons rose from
  1,856 to 1,994 of 4,044 decisions (hands containing a comparable decision:
  1,993 → 2,116; total comparisons 2,054 → 2,192 of 7,273). Deviations were
  unchanged (6). The flop figure is unchanged and structural: only 8 of 1,254
  flop decisions reached the specified BTN-versus-BB line and none matched a
  solved board, so widening flop coverage requires solving games on demand at
  review time rather than enlarging the shipped pack.
- **Replay decision jump labels** now call a first bet on a street "ベット"
  instead of "レイズ", matching the live history and the audit panel.
- **Pot display continuity.** After settlement the table showed only the
  contested pots, so the displayed pot shrank by any uncalled refund at hand
  end. The table and newly stored hand records now show the hand's total pot
  including the refunded part; the settlement breakdown is unchanged.
- **Stack reset note.** The hand-result panel now states that every hand
  starts at 100 BB and only the profit/loss carries into the session totals
  (previously stated only on the lobby screen).
- **README** corrected: session review statistics cover the human seat only.
- Service worker and page release markers bumped together to 10
  (`sw.js` and `offline-ready.js` must always match).

Verification on this branch: 81 Node tests pass (including new RFI size
cases); `verify-equity`, `verify-rfi-sources` (0 differences),
`verify-position-solutions`, the flop-matchup regeneration check and the
free-play storage scenarios pass; a browser play-through of six hands and an
old-release (v1) upgrade to this release both reach オフライン準備完了 and
reload offline. In this sandbox, `verify-free-play.cjs` stops at its
`navigator.onLine` assertion after the cold-restart checks — the headless
shell does not flip `navigator.onLine` under offline emulation; the same
stop occurs on unmodified `main`, so it is an environment limit, not a
regression.

### Addendum — branch `muse/free-play-flow` (2026-11-29, table flow changes)

Requested table-flow changes. No reference data, ranges or solver output
were altered, and the commit model is unchanged: one hero interaction is
still exactly one IndexedDB transaction and one revision.

- **CPU actions are shown one at a time.** The controller now hands the UI
  every intermediate frame of the committed hand, and the table steps
  through them (about 0.5 s per action, compressed to a ~3 s budget on long
  sequences; tapping the table or the skip button jumps to the committed
  state) before the hero's controls unlock. Previously all CPU actions
  landed at once and it was suddenly the hero's turn again. Sound cues are
  unchanged: they still fire once per commit (hero action, last audible
  opponent action, turn alert), as `verify-table-sounds.cjs` specifies.
- **Folding deals the next hand in the same commit.** The folded hand is
  settled and recorded exactly as before; the session then advances to the
  next deal inside the same transaction instead of parking on the result
  panel behind a Next button. `verify-free-play-storage.cjs` was updated
  to the new contract (after a fold the table shows the next hand; the
  history row, star flag, totals and single-revision assertions are
  unchanged).
- **Hand history replay reveals all dealt cards**, including folded
  players'. Live play is untouched: the engine view still hides opponent
  cards until a showdown, and the replay change only fills cards into
  review frames built by `inspect()`.
- Confirmed behaviour, unchanged: every completed hand is written to the
  history store whether or not it is starred; the star is only a flag and
  a list filter.
- Service worker and page release markers bumped together to 11.

Verification on this branch: 81 Node tests pass; the storage scenarios pass
in full under the new fold contract; a browser play-through confirmed the
playback state appears before the hero's controls unlock, a fold advances
straight to the next deal with no Next button, and the replay of the folded
hand shows all five CPU hands from the first frame. In this sandbox,
`verify-free-play.cjs` and `verify-table-sounds.cjs` stop at the same
headless-shell `navigator.onLine` assertions as unmodified `main`.

### Addendum — branch `muse/table-chips` (2026-11-29, wager chips on the felt)

- **Free-play table:** each seat's current-street wager is now shown as a
  chip with its amount in front of the seat, replacing the small "投入"
  text line. The most recent action also carries a plain-language badge
  (ベット / レイズ / コール / チェック / オールイン), highlighted, so the
  flow is readable during the step-by-step playback without opening the
  action log. Chips clear when the street changes, as at a real table.
- **Practice table:** a seat whose determined action is a bet or a call
  gets the same chip-and-amount marker in front of it on the felt oval.
- Action wording was audited: the log, buttons, seat states and audit
  panel all use the plain terms ベット / レイズ / コール / チェック /
  フォールド / オールイン.
- Verified in a browser: blinds appear as 0.5 BB / 1 BB chips at the deal,
  the latest actor's badge updates per playback step, and a practice
  question with a 16 BB bet shows the chip in front of the bettor.
- Service worker and page release markers bumped together to 12.

### Addendum — offline status after an update (same branch, 2026-11-29)

The failure in the owner's screenshot is reproduced and fixed. With the
previous release's page still open, deploying a new release went ready →
preparing → **error, permanently**: the new worker activates under the old
page (skipWaiting + claim), and its status reply carried the *new* release
number, which the old page's exact-version check rejected even though the
offline shell was fully cached. Only a manual reload recovered. The
worker's status handler now answers in the requester's own version terms
whenever the current shell is complete (the pre-existing 6/7/8 shim,
generalised). Re-running the same reproduction now goes ready → preparing
→ ready with no reload. On the owner's Chrome the status had already
recovered to オフライン準備完了 by the time it was inspected; the failure
is specific to the update transition window.

### Addendum — branch `muse/persistent-stacks` (2026-11-29, stacks carry over)

- **Cash-game persistence:** free play no longer resets stacks each hand.
  The next deal (including the fold auto-advance) starts from the finished
  hand's final stacks. A CPU below the big blind reloads to 100 BB at the
  deal; the hero gets explicit controls on the result panel — 次のハンド,
  100 BBまで追加 (or リバイ when busted), and 全員100 BBで次のハンド
  (fresh-table reset). Session net still accumulates from settlements, so
  top-ups and reloads never distort the score.
- **Review honesty kept:** the RFI comparison already scoped itself to
  hands where all six seats start at exactly 100 BB; drifted-stack hands
  are now reported uncovered with the reason 「RFIチャートの卓・スタック
  条件外」, and the result panel and README say so. Postflop references
  scope themselves out by line matching as before.
- Verified in a browser at the deal frame: final stacks [88.5, 111.5, 100,
  100, 100, 100] BB carried into the next hand exactly (only the posted
  blinds differ); top-up put the hero back to 100 BB before posting; the
  reset returned every seat to 100 BB. The live-controls verifier's
  advance step now clicks the rebuy button when the hero is busted.
- Service worker and page release markers bumped together to 13.

### Addendum — branch `muse/table-layout` (2026-11-29, taller tables)

- **More vertical room on both tables.** Free-play felt: clamp(172px,
  48vw, 220px) → clamp(250px, min(68vw, 40vh), 320px); showdown felt
  slightly taller again; the ≤360px fixed height goes 166px →
  min(240px, 38vh) (252px/40vh showdown). Practice oval: clamp(168px,
  48vw, 230px) → clamp(168px, min(68vw, 32vh), 330px). The vh caps keep
  the smallest checked viewport (320×568) fitting without scrolling, as
  the mobile-layout verifier requires; at 390×844 both tables render
  265px tall. Seat, chip and board positions are percentage-based, so
  the extra height spreads the seats and wager chips out instead of
  stretching anything.
- The practice bet chip's interpolation toward the table centre goes
  0.24 → 0.45 so the chip clears the seat's status pill on side seats.
- Verified with 390×844 screenshots in both modes: felts render at
  265px, chips and badges sit clear of seat labels, no overlaps.
  scripts/verify-mobile-layout.cjs passes at all its viewports.
- Service worker and page release markers bumped together to 14.

### Addendum — branch `muse/fold-play-out` (2026-11-29, folded hands play out)

- The fold auto-advance added in PR #2 is removed at the owner's
  request: it settled a folded hand instantly and dealt the next one,
  hiding the rest of the hand and making the table's chip movement
  impossible to follow. A fold is now an ordinary action — the
  remaining CPUs finish the hand with the usual step-by-step playback,
  the result is shown, and the player advances with Next (or the
  top-up / rebuy / reset controls).
- Verified in a browser over six hands: after a fold the table stays on
  the same hand until it completes, the result panel appears, the six
  stacks sum to exactly 600 BB after every hand, and the next deal
  carries the final stacks over (only the posted blinds differ).
- The storage verifier's fold scenario now waits for the result state
  instead of the next deal.
- **Pot totals corrected (reverts part of PR #1):** after settlement
  the felt again shows the contested pots only (the engine's
  result.pot), and the hand record stored for the history list uses
  the same contested pot instead of the gross total. The PR #1 change added uncalled refunds into the shown
  total, but refunded chips were never part of a pot — they go straight
  back to the bettor — so the shown pot stopped agreeing with the
  stacks and the settlement breakdown whenever a hand ended on an
  uncalled bet. The live-controls verifier's pot assertion encodes the
  contested-pot contract and now passes on folded hands too.
- The same verifier's replay assertions are updated to the PR #2
  contract the owner requested: study replay shows every seat's dealt
  cards from the first frame, folded or not (the live table still
  hides them until showdown). Its archive check likewise moves from
  the old all-200 start assertion to the persistent-stack chain: each
  hand must start from the previous hand's final stacks, with the CPU
  reload and hero rebuy rules applied. With the one headless-shell
  limitation (navigator.onLine) scaffolded out locally, the full
  100-hand live-controls run passes end to end, including the cold
  offline restart and the archive audit.
- Service worker and page release markers bumped together to 15.

## Addendum — 2026-11-29 open-range overlay (RELEASE 16)

- **Aggregation (open-range.js):** replays each stored record and keeps
  only the hero's first preflop decision when nobody had voluntarily
  entered the pot (stack sizes unfiltered, per the owner's choice).
  Eight new unit tests cover first-in folds/raises, limp and raise
  exclusion, SB completion, the BB walk, drifted stacks, and malformed
  records (suite total 89).
- **Browser smoke:** six hands played through the live controls, then
  the panel was opened from the lobby. The grid renders 169 cells; the
  footer totals and every position tab matched an in-page recomputation
  over the same IndexedDB records exactly (6 records, 4 counted, 2
  excluded), the summary line and cell detail agreed, and no page
  errors occurred.

## Addendum — 2026-11-29 open-range display revision (RELEASE 17)

- **Owner feedback:** the first overlay (chart shade + actual bar) was
  hard to read. The grid now follows the owner's design: one layer is
  the fill, the other is the cell border. Default fill is the hero's
  actual raise share (orange), the border encodes the chart frequency
  (green, width and opacity scaled); a toggle swaps the fill to the
  chart (green) with the actual share moving to the border (orange).
  Dealt cells carry their sample count; opening the panel selects the
  position with the most opportunities.
- **Browser smoke:** six hands (mixed fold/raise policy), panel totals
  matched the in-page recomputation again, the toggle changed and
  restored a known cell's fill exactly, and both modes were screenshot-
  checked for legibility. No page errors.

## Addendum — 2026-11-29 open-range deviation alerts (RELEASE 18)

- **Owner feedback:** off-chart opens need a red warning, and missed
  opens need an expression too. Cells now get a red inset frame when
  the chart and the record disagree completely: chart 0% but raised at
  least once (the fill also turns red in actual-fill mode), or chart
  100% but never raised. Mixed-frequency chart cells never alert. The
  tapped-cell detail spells the warning out in words.
- **Browser smoke:** ten hands with a raise-every-first-in policy
  produced three genuine off-chart opens (Q6o UTG, J6o CO, 64o BTN);
  all three carried the red frame, the detail warning text matched,
  and panel totals again matched the recomputation. No page errors.

## Addendum — 2026-11-29 quieter chart borders (RELEASE 19)

- **Owner suggestion:** the scaled solid chart borders competed with
  the fill. The border layer is now a uniform 1 px dashed line whose
  color depth alone carries the frequency; zero-frequency cells keep
  the plain hairline. Deviation frames and fills are unchanged and
  stand out more against the quieter borders.
- **Browser smoke:** ten hands, raise-every-first-in policy; totals
  matched the recomputation, three off-chart opens (T9o, 83o, 52o,
  62o across positions) carried the red frame, both modes were
  screenshot-checked. No page errors.

## Addendum — 2026-11-29 flop feedback numbers (RELEASE 20)

- **Owner feedback:** a close flop verdict (bottom pair + open-ended
  straight draw, share 32.9% vs 37.5% required) is not learnable from
  the verdict text alone; the numbers existed only in the hint panel
  further down the page. The flop feedback now always leads with the
  numeric basis: equity share, required equity, call EV, and the
  win/tie/loss counts over all runouts.
- **Tests:** two new unit tests deal the owner's exact spot
  (6♦5♥ on 8♠7♦5♣ vs 9♠5♠, independently enumerated at 258/136/596)
  and a correct-call spot, asserting the rendered numbers equal
  flopCallMetrics and the verdict agrees with them. Suite 91/91.
  A browser pass on the same spot confirmed the rendered figures
  (32.9% / 37.5% / −2.19 BB) with no page errors.

## Addendum — 2026-11-29 vs-open drill (RELEASE 21)

- **Owner request:** a drill for facing a single open raise (fold /
  call / 3-bet), modelled on a preflop trainer app he screenshotted,
  after a data-source investigation he approved first.
- **Source:** Pokalab's own preflop solver tree (6-max, 100BB, GG
  rake 5% capped at 10BB, opens 2.5BB / SB 3BB), retrieved from the
  public bundle files behind pokalab.com/strategy — no account was
  needed. Extraction method, cross-checks and the rejected
  alternatives (HoldemPro as primary, the NL50 PDF tree) are recorded
  in research/vs-open/SOURCING.md (local archive). Extracted
  aggregates reproduce the app's displayed values exactly for
  BTN vs CO, SB vs BTN and BB vs BTN, and sit within 0.5pt of the
  NL50 PDF tree for all five BB matchups.
- **Tree fact that shapes the drill:** MP and CO have no call action
  (3-bet to 7.5BB or fold); BTN/SB flat about 5%; the BB defends
  wide. The drill offers exactly the actions the tree has.
- **Tests:** five new unit tests pin the 15 matchups (row sums,
  aggregates vs the verified values, AA/72o extremes, call-option
  presence, 3-bet sizes, opener widths) and three drill flows
  (BTN call graded ◎, MP no-call button, BB 3-bet). Suite 96/96.
  Verifiers: mobile layout (after the selector rework below),
  RFI sources, equity, position solutions, free-play sample and
  storage all pass.
- **Layout:** a fourth mode button no longer fits the side-by-side
  selector row at phone widths, so the format and mode selectors now
  stack full-width. The mobile-layout verifier's same-row assertion
  was replaced with per-row alignment plus a no-clipped-label check.
  At heights ≤640px the selector labels are visually hidden and the
  table's vh factor drops (32→26, floor 158px) so the 320×568 fit
  the owner requires still holds; the cascade order of that media
  query matters (it must follow the base .oval-wrap rule).

## Addendum — 2026-11-29 vs-open source tree NL10 → NL50 (RELEASE 22)

- **Owner request:** after registering a free Pokalab account (his
  instruction; account held by the agent), extract the NL50 tree's
  full matchup matrix, compare it with the shipped NL10 data, and
  proceed with the implementation.
- **Source:** the same Pokalab solver family, NL50 tree (6-max,
  100BB, GG rake 5% capped at 4BB, opens 2.5BB / SB 3BB). The NL50
  bundle files are auth-gated, so the owner downloaded them in his
  own browser and supplied them; the pf_tree.json is byte-identical
  to NL10's (same tree structure), only gto_profile.json differs.
- **Verification of the supplied files:** extracted aggregates match
  the app's displayed NL50 aggregates for all 15 matchups exactly
  (to display rounding), and the published PDF aggregates for all
  five BB matchups exactly. Opener widths: 17.6 / 22.3 / 29.1 /
  43.6 / 43.5.
- **Comparison vs NL10:** combo-weighted aggregates differ by at
  most 0.5pt across all 45 values; per hand, 52 of 2535 cells
  change their top action (all boundary hands, e.g. A8s, K5s,
  65s) and the largest single-cell shift is 0.467.
- **Changes:** vs-open-data.js regenerated from the NL50 tree;
  source wording updated in the Learn tab, the drill's source
  notes and the README (NL50, 4BB cap); test pins moved to the
  NL50 aggregates and opener widths (JTs vs CO: call 62% /
  3-bet 38%). Suite 96/96; mobile layout, RFI sources, equity,
  position solutions, free-play sample and storage verifiers
  all pass.

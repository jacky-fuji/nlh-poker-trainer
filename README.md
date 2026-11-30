# NLH Poker Trainer

A No-Limit Hold'em **cash game** trainer that runs as an installable **Progressive Web App (PWA)**. All practice works offline once the app shows **オフライン準備完了**.

The trainer measures chips in big blinds (BB). It uses a 0.5BB small blind and a 1BB big blind. The RFI charts assume 100BB effective stacks. The flop and comparison exercises specify their own stacks.

## Features

- **RFI (Raise First In) trainer** — 6-max and 9-max. Choose an action after seeing your hand, the seats, posted blinds and action history. Choose the raise size in a second step. The 6-max small-blind drill asks whether to raise because the source groups folds and limps together.
- **RFI deal selection** — Open **RFIの配り方** beneath the answer buttons. **通常の配札** deals two cards from a shuffled deck. **全ハンドを一巡** deals every starting-hand class at every opening seat once in shuffled order, with fresh suits. A pass contains 845 questions at 6-max and 1,352 at 9-max. Each format tracks its own progress until the page is reloaded.
- **Chart frequencies and feedback** — A single decision can match either branch of a published mix. For example, the 6-max button raises `87o` 22% of the time and folds 78%. The trainer shows those frequencies and accepts both actions. Steal break-even calculations use the actual blinds and the amount of new money risked.
- **Inline range chart** — Under the feedback, a collapsible 13x13 range grid highlights exactly where your hand sits in the opening range for that position, without leaving the question screen.
- **Vs-open drill （対オープン)** — 6-max only. One player opens to 2.5BB (SB 3BB) and everyone else folds to you; answer fold, call or 3-bet across all 15 hero/opener matchups. Frequencies are Pokalab's own preflop solver tree (NL50, GG rake 5% capped at 4BB, 100BB); in that tree MP and CO have no call (3-bet or fold), BTN and SB flat about 5%, and only the BB defends wide. Feedback shows the hand's exact mix and a split-colour range grid for the matchup. Choosing 9-max while this mode is active returns to the RFI drill, since the source tree is 6-max.
- **Flop drills** — 168 different boards support 456 questions across both table formats. There are 148 call/fold matchups. Four have their original price and 144 each offer three different bet sizes. On 48 of those matchups the price changes the correct action. Opponents' hands are given, everyone checks to showdown after a call, and rake is zero.
- **Bet sizing** — 20 of the flop boards are sizing exercises. They cover a specified betting plan, the pot after one or two calls, the price offered to the last caller, the stack left behind, and turn SPR. All offered sizes satisfying the target are accepted. Each block of three flop questions contains two call/fold decisions and one sizing decision. Each type cycles through its boards before reusing one.
- **BTN vs BB** — Open **比較 → BTN 対 BB** to act first as BB, act after a check as BTN, or face an all-in from either seat. Six boards, three starting SPRs (1, 4, 8) and explicit weighted ranges give 999 reachable private-hand decisions. Compare the same hand across depths or seats when both situations occur. Each action's EV and the displayed frequencies come from a solved two-action flop game.
- **Unequal stacks** — **比較 → スタック・ポット** contains 12 pairs (24 questions). Change one player's starting stack and compare the call EV, effective stack, SPR, eligible main/side pots or uncalled refund. The problem states the action taken by any player behind and any equity used for the calculation.
- **Optional math hints** — Pot odds and break-even equity, showdown equity (EQT), and call EV each have three display settings. Show a value immediately, after answering (the default), or keep it hidden. Call EV is the expected gain or loss in BB from calling relative to folding. Display preferences are saved on this device.
- **Range viewer & editor** — Full 13x13 charts per position. Tap a cell to cycle its frequency (0% → 50% → 100%) and save your own adjustments; edits are reflected in the trainer.
- **Learn tab** — Position concepts, live-game open sizing (at $1/$3 live, 2–2.5BB opens get called too often; 3BB+ is the practical standard), playing against limpers / isolation raises, and the postflop sizing framework (25% / 33% / 66% / 80% / 120% pot).
- **Score tracking** — The **成績** tab shows cumulative answers, accuracy, the current and longest correct streak, per-position results and recent RFI mistakes. It saves each graded answer to local storage and restores scores on reopen. **成績をリセット** clears scores, analysis and mistakes after confirmation.
- **Practice analysis** — In **成績 → RFIの判断分析**, choose the table format and dealing mode. The position bars show wrong answers by category. Open a position to see the relevant opportunity counts, example hands and targeted review. Mixed decisions compare actual raises with the sum of the chart frequencies on the same decisions. The flop summary shows costly calls and folds and their total expected-value gap in BB.

## 対局（6人卓フリープレイ）

「対局」からセッションを開始すると、自分と5人のCPUが1卓を囲みます。「効果音」をオンにすると、チェックのノック音、チップ音、自分の手番の通知音が鳴ります。設定は端末に保存され、オフラインでも使えます。最初のハンドは全員100BBで開始し、スタックはハンドをまたいで引き継がれます（キャッシュゲーム形式）。チップが尽きたCPUは次のハンドで100BBにリロードし、自分はハンドの合間に100BBまでの追加やリバイができます。ブラインドは0.5/1BB、レーキはゼロです。ボタンが1席ずつ移動し、精算した収支はセッションに累積します。振り返りで参照モデルと比較されるのは、全員が100BBで開始したハンドだけです（それ以外のハンドは「スタック条件外」として理由つきで対象外になります）。CPUのアクションは1つずつ順番に表示されるので、自分の手番までにどう回ってきたかを追えます（表示はタップでスキップできます）。各プレイヤーがこのストリートに出したチップは卓上のチップで表示され、直近のアクションには「ベット／レイズ／コール／チェック／オールイン」のバッジが付きます。練習モードの卓でも、ベットやコールをした席の前にチップが表示されます。自分がフォールドしても、残りのプレイヤーでハンドが最後まで進行し、結果が表示されます。次の配札へは「次のハンド」で進みます。フォールドしたハンドも含め、完了したハンドはすべてハンド履歴に記録され、振り返りの再生ではフォールドしたプレイヤーを含む全員の手札が見えます（対局中はショーダウンまで公開されません）。ハンドが自分のアクションなしに決着した場合は「次のハンド」で次の配札に進みます。対局一覧の「オープンレンジ実態」では、全記録から再構成した「誰も参加していないポットでの最初の判断」だけをポジション別に集計し、参照チャート（Sharkling 6-max RFI、100 BB前提）の頻度に自分の実際のレイズ割合を重ねて表示します。集計はスタックを問わないため、チャートは評価ではなく参考として扱います。サイズ指定はそのストリートでの合計額を0.5BB刻みで入力します。

- レギュラー、タイト、コーリングステーション、ルースアグレッシブ、トラッパーが対戦相手です。各CPUは自分の手札、公開ボード、アクションと残りスタックを使って判断します。
- 気になるハンドに☆を付けておき、「一時停止」またはハンド完了後の「セッション終了」で振り返ります。自分のVPIP・PFR・3ベット、収支と対象件数、ポジション別の成績を確認できます（CPU各席の統計は表示されません）。ハンド履歴を1手ずつ再生し、自分の判断に直接移動できます。
- 元の6-maxオープン表、BTN対BBの限定フロップモデル、条件が合うヘッズアップのリバーモデルを、実際の判断時点に照合します。参照戦略と選択できるサイズ、EVを比較できる範囲は局面ごとに表示します。リバーで両者のレンジを一様と仮定した参考値は、集計でも件数を区別します。相手CPUに合わせた最適反応は採点に含みません。[参照の条件](docs/SOURCES.md#free-play-reference-games)
- 現在のハンド、完了した対局、履歴と☆はこの端末のIndexedDBに保存します。次に「対局」を開くと進行中のハンドから再開できます。「オフライン準備完了」後は、対局も履歴の解析も通信なしで使えます。

## Data sources & assumptions

RFI frequencies come from the following published charts. For the BTN vs BB comparison, the repository includes its own illustrative ranges, game definition, solver and independent verifier.

| Format | Primary source | Assumptions |
| --- | --- | --- |
| 6-max RFI | Sharkling solver charts (100BB cash) | Mixed raise frequencies, raise-only SB chart |
| 9-max RFI | PokerMadman published full-ring charts | 100BB, pure strategies |

Cross-checks: GTO Mentor's published 100BB 6-max charts (some borderline frequencies differ — e.g. Button `87o` is 10% there vs. 22% in the primary source; the app follows the primary source and documents the difference in-app).

Published open rates reproduced exactly by the embedded data:

- 6-max: UTG 16.6% / MP 21.5% / CO 29.6% / BTN 49.3% / SB 40.6%
- 9-max: UTG 11.0% / UTG+1 12.4% / LJ 19.5% / BTN 44.8% (etc.)

The RFI sizing exercise uses 2.5BB outside the blinds and 3BB in the SB. Frequencies come from the chart for the selected table format. Heads-up preflop and vs-open (3-bet / call / fold) frequencies are outside the current drill bank.

See [docs/SOURCES.md](docs/SOURCES.md) for details.

## PWA / offline

- **Before going offline**, install or add the app to the home screen, open it from that icon while connected, and wait for **オフライン準備完了** in the header. You can close the app and launch it from that icon without a connection. If preparation fails, reconnect and use **再試行**.
- The service worker saves the UI, icons and every exercise bank together. It confirms that all files are present before the readiness message appears. A failed update leaves the previous installation available. Dealing, grading and hints run on the device.
- Scores, analysis and math-hint preferences live in the browser's local storage and work offline. Analysis starts with answers graded in this release. Range edits last for the current session.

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

From the repository root, run the seeded drill tests, reproduce the matchup bank and independently verify its equity with Node.js. These commands work offline without installing dependencies.

```sh
node --test tests/*.test.cjs
node scripts/generate-flop-matchups.cjs --check
node scripts/verify-equity.cjs
node scripts/verify-position-solutions.cjs
```

The tests exercise the app's answer handlers and compare showdown equities and strategies to independent calculations. To reproduce the position data, use `python3 scripts/generate-position-solutions.py --check` with NumPy and SciPy.

With Playwright and Chromium available, run `node scripts/verify-mobile-layout.cjs` to check portrait layouts and keyboard access. Run `node scripts/verify-pwa.cjs` to check offline preparation, upgrades, a cold launch and recovery of saved scores. On Linux, add `--installed` to test both fresh and upgraded installations in standalone windows with the server stopped.

To reproduce the free-play flop pack, run `python3 scripts/generate-free-play-flops.py --check` with NumPy and SciPy. To exercise the actual table, run `node scripts/verify-free-play.cjs --installed` on Linux and `node scripts/verify-free-play-storage.cjs` for storage conflicts and interrupted payouts. Run `node scripts/verify-table-sounds.cjs` to check synthesized cues, mute and offline persistence in Chromium. The seeded coverage sample is available through `node scripts/verify-free-play-sample.cjs`.

See [docs/VERIFICATION.md](docs/VERIFICATION.md) for the latest results.

## Project status / roadmap

MVP. Known limitations and next steps:

- Heads-up preflop and vs-open drills with sourced frequencies.
- Turn/river drills with the same action-history rigor as the flop module.

## Disclaimer

Training tool only. Preflop charts describe solver output for one specific set of assumptions (stack depth, rake, open size, opponent model); they are a baseline to study, not a guarantee of results in any particular game.

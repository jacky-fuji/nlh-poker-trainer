'use strict';

var FreePlayReview = (function () {
  const seats = ['UTG', 'MP', 'CO', 'BTN', 'SB', 'BB'];
  const hero = 0;
  const chipsPerBB = 2;
  const rfiReference = 'sharkling-rfi';
  const rfiScope = 'Sharkling 6-max RFI（100 BB・レイズ頻度）';
  const rfiLimits = '未参加ポットでのレイズ頻度を原本と比較します。出典の正確なオープン額・レーキ・各アクションのEVは公表されていません。レイズ額そのものは評価せず、6BBまでのオープンについて「レイズするか否か」の判断だけを比較します。';
  const streets = {flop:'フロップ', turn:'ターン', river:'リバー'};

  function engineFor(options) {
    return options.engine || (typeof FreeEngine !== 'undefined' ? FreeEngine : require('./free-play-engine.js'));
  }

  function handClass(cards) {
    const order = 'AKQJT98765432';
    const [first, second] = cards;
    const a = first[0], b = second[0];
    if (a === b) return a + b;
    return (order.indexOf(a) < order.indexOf(b) ? a + b : b + a) + (first.slice(1) === second.slice(1) ? 's' : 'o');
  }

  function stat() {
    return {count:0, opportunities:0};
  }

  function emptyStats() {
    return {hands:0, netBB:0, vpip:stat(), pfr:stat(), threeBet:stat()};
  }

  function emptyCoverage() {
    return {total:0, compared:0, rfi:0, postflop:0, neutralRiver:0, uncovered:0, withEV:0, mixed:0, deviations:0};
  }

  function uncovered(scope, reason, model = 'none', options = [], reference = null) {
    return {model, reference, status:'uncovered', scope, reason, options, lossBB:null, cause:null};
  }

  function chartFrequency(row, hk) {
    if (!row) return null;
    const frequency = Object.hasOwn(row, hk) ? row[hk] : 0;
    return Number.isFinite(frequency) && frequency >= 0 && frequency <= 1 ? frequency : null;
  }

  function rfi(view, action, preflop, table) {
    if (preflop.raises) {
      return uncovered('レイズを受けたプリフロップ', 'オープンへのコール、3ベット、その後の応戦には、このRFIチャートの頻度を適用できません。');
    }
    if (preflop.voluntary) {
      return uncovered('リンプのあったプリフロップ', '先にコールした席がいます。リンプ後の選択に対応する参照レンジはありません。');
    }
    const {pos, cards} = view.seats[hero];
    if (pos === 'BB' || view.seats.length !== 6 || view.seats.some(seat => seat.sittingOut || seat.start !== 100 * chipsPerBB)) {
      return uncovered('RFIチャートの卓・スタック条件外', 'このレビューでは6席が100 BBで開始し、先行参加のない局面を原本と比較します。');
    }
    const frequency = chartFrequency(table?.[pos], handClass(cards));
    if (frequency === null) return uncovered('RFIの参照値なし', 'この席の原本チャートを読み取れませんでした。');
    const smallBlind = pos === 'SB';
    const other = smallBlind ? 'nonraise' : 'fold';
    const options = [{action:'raise', frequency, evBB:null}, {action:other, frequency:1 - frequency, evBB:null}];
    if (action.type === 'call' && !smallBlind) {
      return uncovered('原本にないオープンリンプ', 'この席のチャートはレイズ／フォールドを比較します。オープンリンプの価値は計算できません。', 'rfi', options, rfiReference);
    }
    // The chart grades the decision to raise, not the size: the publisher does
    // not identify the solver's open size, so any ordinary open (up to the
    // trainer's largest exercise size, 6 BB) is compared as a raise. A jam-like
    // open stays outside, so a 100% cell never reads as endorsing a 100 BB jam.
    if (action.type === 'raise' && action.to > 12) {
      return uncovered('参照外のオープン額', 'この額でのオープンは比較対象外です。表示頻度はレイズする手の参考値で、採用額の評価ではありません。', 'rfi', options, rfiReference);
    }
    const choice = action.type === 'raise' ? 'raise' : other;
    const probability = choice === 'raise' ? frequency : 1 - frequency;
    const status = probability === 0 ? 'deviation' : probability < 1 ? 'mixed' : 'supported';
    const cause = status !== 'deviation' ? null : choice === 'raise' ? 'レンジ外のオープン' : 'オープンの見送り';
    const sbNote = smallBlind ? ' SBの「レイズしない」はリンプとフォールドの合計で、両者の内訳は不明です。' : '';
    return {model:'rfi', reference:rfiReference, status, scope:rfiScope, reason:rfiLimits + sbNote, options, choice, lossBB:null, cause};
  }

  function postflop(view, action, table, reference) {
    if (view.street !== 'river' && view.street !== 'flop') {
      return uncovered(streets[view.street] + 'の参照値なし', 'このストリートの自由対局に対応する参照戦略はありません。');
    }
    const btnFrequency = table?.BTN ? hk => chartFrequency(table.BTN, hk) : undefined;
    const result = reference && reference.lookup(view, btnFrequency);
    if (!result) {
      const reason = view.street === 'flop' ?
        '対象はBTNのオープンにBBだけがコールしたポットの指定局面です。このボード、ハンド、またはアクション履歴の参照値がありません。' :
        'リバーではBTN対BBの指定レンジ、または両席に一様レンジを仮定して比較します。リバー開始時に3人以上が残っていた局面や、レイズへの応戦には参照値がありません。';
      return uncovered(streets[view.street] + 'の参照条件外', reason);
    }
    const options = Object.entries(result.frequencies).map(([name, frequency]) => ({
      action:name, frequency, evBB:result.evBB[name], ...(name === 'raise' ? {toBB:result.raiseToBB} : {})
    }));
    const assumptions = Array.isArray(result.assumptions) ? result.assumptions.join(' ') : result.assumptions;
    const choice = options.find(option => option.action === action.type);
    if (!choice || (choice.action === 'raise' && action.to / chipsPerBB !== result.raiseToBB)) {
      return uncovered(streets[view.street] + 'の参照アクション外', '選んだアクションやベット額は、この限定ゲームの選択肢にありません。 ' + assumptions, 'postflop', options, result.reference);
    }
    const details = {model:'postflop', reference:result.reference ?? null, scope:result.title, reason:assumptions, options, choice:choice.action,
      modelGapBB:result.gapBB, toleranceBB:result.toleranceBB, equity:result.equity};
    const finiteValues = options.every(option => Number.isFinite(option.evBB));
    const difference = finiteValues ? Math.max(...options.map(option => option.evBB)) - choice.evBB : NaN;
    if (result.grading === 'mixed' && choice.frequency > 0 && result.preferred.includes(choice.action) &&
        difference <= result.toleranceBB) {
      return {...details, status:'mixed', lossBB:0, cause:null};
    }
    if (result.grading !== 'directional' || !Number.isFinite(result.toleranceBB) || !finiteValues) {
      return {...details, status:'uncovered', scope:streets[view.street] + '参照の精度内', reason:'この限定モデルでは選択の優劣を判別できません。 ' + assumptions, lossBB:null, cause:null};
    }
    const inferior = !result.preferred.includes(choice.action) && difference > result.toleranceBB;
    const causes = {check:'参照モデルでのベットの見送り', raise:'参照モデルでのベット', call:'参照モデルでのコール', fold:'参照モデルでのフォールド'};
    return {...details, status:inferior ? 'deviation' : 'supported',
      lossBB:inferior ? difference : 0, cause:inferior ? causes[choice.action] : null};
  }

  function recordCoverage(coverage, decision) {
    coverage.total++;
    if (decision.status === 'uncovered') {
      coverage.uncovered++;
      return;
    }
    coverage.compared++;
    coverage[decision.model]++;
    if (decision.reference === 'river-neutral') coverage.neutralRiver++;
    if (decision.lossBB !== null) coverage.withEV++;
    if (decision.status === 'mixed') coverage.mixed++;
    if (decision.status === 'deviation') coverage.deviations++;
  }

  function hand(record, options = {}) {
    const engine = engineFor(options);
    const finished = record.done === undefined ? engine.replay(record.initial, record.actions) : record;
    if (!finished.done) throw new Error('完了したハンドだけを振り返れます。');
    const final = engine.view(finished, hero);
    const player = final.seats[hero];
    const table = options.rfiTable;
    const reference = options.postflop ?? (typeof FreePlayPostflop !== 'undefined' ? FreePlayPostflop :
      typeof require === 'function' ? require('./free-play-postflop.js') : null);
    const current = engine.newHand(record.initial);
    const decisions = [], stats = emptyStats(), coverage = emptyCoverage();
    const preflop = {raises:0, voluntary:false};
    stats.hands = player.sittingOut ? 0 : 1;
    stats.netBB = (player.stack - player.start) / chipsPerBB;
    for (const [actionIndex, action] of record.actions.entries()) {
      const isPreflop = current.street === 'preflop';
      if (current.actor === hero) {
        // Never pass the full engine hand (seed, deck, mucked hands) to a reference.
        const view = engine.view(current, hero);
        const assessment = isPreflop ? rfi(view, action, preflop, table) : postflop(view, action, table, reference);
        const decision = {actionIndex, street:view.street, position:player.pos, board:[...view.board],
          action:{type:action.type, toBB:action.type === 'raise' ? action.to / chipsPerBB : null}, ...assessment};
        decisions.push(decision);
        recordCoverage(coverage, decision);
        if (isPreflop) {
          const raised = action.type === 'raise';
          if (view.legal.call > 0 || view.legal.raise) stats.vpip.opportunities = 1;
          if (raised || (action.type === 'call' && view.legal.call > 0)) stats.vpip.count = 1;
          if (view.legal.raise) stats.pfr.opportunities = 1;
          if (raised) stats.pfr.count = 1;
          if (preflop.raises === 1 && view.legal.raise) {
            stats.threeBet.opportunities = 1;
            if (raised) stats.threeBet.count = 1;
          }
        }
      }
      if (isPreflop && (action.type === 'call' || action.type === 'raise')) {
        preflop.voluntary = true;
        if (action.type === 'raise') preflop.raises++;
      }
      engine.act(current, action);
    }
    return {number:final.number, position:player.pos, cards:[...player.cards], board:[...final.board],
      netBB:stats.netBB, stats, decisions, coverage};
  }

  function addStats(target, stats) {
    target.hands += stats.hands;
    target.netBB += stats.netBB;
    for (const key of ['vpip', 'pfr', 'threeBet']) {
      target[key].count += stats[key].count;
      target[key].opportunities += stats[key].opportunities;
    }
  }

  function summary(reports) {
    const stats = emptyStats(), coverage = emptyCoverage(), losses = [];
    const byPosition = Object.fromEntries(seats.map(pos => [pos, emptyStats()]));
    const causes = new Map(), reasons = new Map();
    for (const report of reports) {
      addStats(stats, report.stats);
      if (byPosition[report.position]) addStats(byPosition[report.position], report.stats);
      for (const key of Object.keys(coverage)) coverage[key] += report.coverage[key] ?? 0;
      for (const decision of report.decisions) {
        if (decision.status === 'uncovered') reasons.set(decision.scope, (reasons.get(decision.scope) || 0) + 1);
        if (decision.cause) causes.set(decision.cause, (causes.get(decision.cause) || 0) + 1);
        if (Number.isFinite(decision.lossBB) && decision.lossBB > 0) {
          losses.push({number:report.number, position:report.position, actionIndex:decision.actionIndex, reference:decision.reference ?? null,
            street:decision.street, scope:decision.scope, lossBB:decision.lossBB});
        }
      }
    }
    losses.sort((a,b) => b.lossBB - a.lossBB || a.number - b.number || a.actionIndex - b.actionIndex);
    const byCount = (entries, key) => Array.from(entries, ([label, count]) => ({[key]:label, count})).sort((a,b) => b.count - a.count);
    return {stats, byPosition, coverage, losses, causes:byCount(causes, 'cause'), reasons:byCount(reasons, 'scope')};
  }

  function replay(record, step, options = {}) {
    if (!Number.isInteger(step) || step < 0 || step > record.actions.length) throw new RangeError('再生位置がハンドの範囲外です。');
    const engine = engineFor(options);
    return engine.view(engine.replay(record.initial, record.actions.slice(0, step)), hero);
  }

  return {hand, summary, replay};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = FreePlayReview;

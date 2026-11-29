// A one-bet BTN versus BB flop model. The solver's ranges and both players'
// policies are fixed before asking about either player's particular cards.
var FreePlayFlopReference = (() => {
  'use strict';
  const faces = '23456789TJQKA', suits = '♠♥♦♣';
  const data = typeof module !== 'undefined' && module.exports ? require('./free-play-flop-data.js') :
    (typeof FreePlayFlopData === 'undefined' ? null : FreePlayFlopData);

  const validCard = card => typeof card === 'string' && card.length === 2 && faces.includes(card[0]) && suits.includes(card[1]);

  function canonical(board) {
    if (!Array.isArray(board) || board.length !== 3 || !board.every(validCard)) return null;
    const sorted = board.slice().sort((a,b) => faces.indexOf(b[0]) - faces.indexOf(a[0]));
    if (new Set(sorted.map(card => card[0])).size !== 3) return null;
    // Assign unused suits in a public fixed order, irrespective of the hole cards.
    const order = [...new Set([...sorted.map(card => card[1]), ...suits])];
    const key = sorted.map(card => card[0] + suits[order.indexOf(card[1])]).join('');
    return data?.[key] ? {key, order} : null;
  }

  function lookup(view) {
    if (!view || view.done || view.street !== 'flop' || view.seats.length !== 6 ||
        view.seats.some(s => s.sittingOut || s.start !== 200)) return null;
    const board = canonical(view.board);
    if (!board) return null;
    const live = view.seats.filter(s => !s.folded);
    const hero = view.seats[view.actor];
    if (live.length !== 2 || !live.some(s => s.pos === 'BB') || !live.some(s => s.pos === 'BTN') ||
        !hero || hero.folded || hero.cards.length !== 2 || !hero.cards.every(validCard) ||
        new Set([...view.board, ...hero.cards]).size !== 5) return null;
    const entries = view.history.filter(e => e.street === 'preflop' && (e.type === 'raise' || e.type === 'call'));
    if (entries.length !== 2 || entries[0].type !== 'raise' || entries[0].to !== 5 || entries[0].seat !== view.button ||
        entries[1].type !== 'call' || entries[1].seat !== view.bb || entries[1].to !== 5) return null;
    const action = view.history.filter(e => e.street === 'flop' && ['check','call','raise','fold'].includes(e.type));
    if (!action.length || action[0].type !== 'check' || action[0].seat !== view.bb) return null;
    const bettor = hero.pos === 'BTN';
    if (bettor) {
      if (action.length !== 1 || view.pot !== 11 || !view.legal.check || !view.legal.raise) return null;
    } else if (hero.pos !== 'BB' || action.length !== 2 || action[1].type !== 'raise' ||
        action[1].seat !== view.button || action[1].to !== 4 || view.pot !== 15 || view.legal.call !== 4) return null;
    const ids = hero.cards.map(card => faces.indexOf(card[0]) * 4 + board.order.indexOf(card[1])).sort((a,b) => a-b);
    const row = data[board.key][hero.pos].find(r => r[0] === 52*ids[0]+ids[1]);
    if (!row) return null;
    const [first, second] = bettor ? ['check','raise'] : ['fold','call'];
    const p = row[1]/10000, v0 = row[2]/10000, v1 = row[3]/10000;
    const mixed = p > 0 && p < 1;
    const close = Math.abs(v1-v0) <= 0.005;
    return {
      reference:'flop-model', title:'BTN対BB・フロップ2BBモデル',
      assumptions:[
        '各席100BB開始。BTNが2.5BBにオープンし、BBだけがコール。5.5BBのポットでBBがチェックした局面です。',
        'BTNは出典の6-maxオープンレンジ、BBは固定のディフェンスレンジを仮定。BBは22–JJ、A2s–AQs、K5s+、Q7s+、J7s+、T7s+、97s+、86s+、75s+、64s+、54s、A8o–AQo、KTo+、QTo+、JTo、T9o、98o。カードの重複を除きます。',
        'BTNはチェックか2BBベット、BBはフォールドかコール。その後のベットとレーキはゼロとして、全ターン・リバーを列挙した限定モデルです。'
      ],
      frequencies:{[first]:1-p,[second]:p}, evBB:{[first]:v0,[second]:v1},
      raiseToBB:bettor ? 2 : null, gapBB:0.0001, toleranceBB:0.005,
      preferred:close ? [first,second] : [v1>v0?second:first],
      grading:close ? (mixed ? 'mixed' : 'uncertain') : 'directional'
    };
  }
  return {lookup};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = FreePlayFlopReference;

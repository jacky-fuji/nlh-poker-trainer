"use strict";

/* All seats in contributionsBB could win the carried pot at street open.
   Amounts added this street are incremental. A fold forfeits eligibility,
   but matched chips stay in the pot. An unmatched top layer is returned. */
function settleStackPots(startPotBB, contributionsBB, foldedSeats = []) {
  const seats = Object.keys(contributionsBB);
  const folded = new Set(foldedSeats);
  const levels = [...new Set(Object.values(contributionsBB))].filter(n => n > 0).sort((a, b) => a - b);
  const pots = [];
  const refundsBB = {};

  function addPot(amountBB, eligible) {
    if (!amountBB) return;
    const last = pots[pots.length - 1];
    if (last && last.eligible.length === eligible.length && eligible.every((p, i) => last.eligible[i] === p)) {
      last.amountBB += amountBB;
    } else {
      pots.push({amountBB, eligible});
    }
  }

  addPot(startPotBB, seats.filter(pos => !folded.has(pos)));
  let previous = 0;
  for (const cap of levels) {
    const paid = seats.filter(pos => contributionsBB[pos] >= cap);
    const layer = (cap - previous) * paid.length;
    if (paid.length === 1) refundsBB[paid[0]] = layer;
    else addPot(layer, paid.filter(pos => !folded.has(pos)));
    previous = cap;
  }
  return {pots, refundsBB};
}

var STACK_DRILLS = (function () {
  // Each pair changes only the named seat's opening stack. A call amount in
  // a move is always the NEW money, including a call after an earlier wager.
  const pairs = [
    {
      id:"hu-jam-ev", title:"ジャムに対するコールEV", kind:"callEV", seat:"BB", depths:[20,80], alternatives:[-21,7],
      question:"フォールドを0BBとして、オールインにコールするEVは？",
      spot:d => ({startPotBB:20, stacksBB:{BB:d,BTN:100}, heroPos:"BTN",
        history:[["BB","bet",d]], projection:[["BTN","call",d]],
        equities:[{seats:["BB","BTN"],equity:0.35}]})
    },
    {
      id:"hu-short-price", title:"相手のジャムをカバーできない場面", kind:"requiredEquity", seat:"BTN", depths:[12,48], alternatives:[12.5,50],
      question:"BTNが手元の全額をコールするための損益分岐EQTは？",
      spot:d => ({startPotBB:24, stacksBB:{BB:72,BTN:d}, heroPos:"BTN",
        history:[["BB","bet",72]], projection:[["BTN","call",d]]})
    },
    {
      id:"hu-refund", title:"ブラインド対決の未コール額", kind:"refund", seat:"BB", depths:[30,65], alternatives:[0,90],
      question:"BBがコールすると、SBが宣言したベットのうち、何BBがSBに返りますか？",
      spot:d => ({startPotBB:16, stacksBB:{SB:90,BB:d}, heroPos:"BB", targetPos:"SB",
        history:[["SB","bet",90]], projection:[["BB","call",d]]})
    },
    {
      id:"hu-start-spr", title:"フロップ開始時の有効SPR", kind:"startSPR", seat:"BB", depths:[36,108], alternatives:[1.5,9],
      question:"フロップ開始時、SBとBBの有効スタックから計算したSPRは？",
      spot:d => ({startPotBB:12, stacksBB:{SB:72,BB:d}, heroPos:"BB", opponentPos:"SB", history:[["SB","check"]]})
    },
    {
      id:"hu-turn-spr", title:"コール後に残るターンのSPR", kind:"nextSPR", seat:"BB", depths:[40,100], alternatives:[1,2.5],
      question:"BTNがコールした場合、ターン開始時のSPRは？",
      spot:d => ({startPotBB:20, stacksBB:{BB:d,BTN:90}, heroPos:"BTN", opponentPos:"BB",
        history:[["BB","bet",10]], projection:[["BTN","call",10]]})
    },
    {
      id:"player-behind", title:"後ろのBTNがコールする場合", kind:"eligiblePot", seat:"BTN", depths:[8,32], alternatives:[58,66],
      question:"COの後ろにBTNが残っています。指定どおり2人ともコールした直後、BTNが争えるポットの合計は？",
      spot:d => ({startPotBB:18, stacksBB:{BB:100,CO:90,BTN:d}, heroPos:"CO", targetPos:"BTN",
        history:[["BB","bet",20]], projection:[["CO","call",20],["BTN","call",Math.min(d,20)]]})
    },
    {
      id:"side-pot", title:"ショートスタックとサイドポット", kind:"sidePot", seat:"SB", depths:[12,24], alternatives:[24,96],
      question:"BTNがコールした直後、BBとBTNだけが争うサイドポットは何BBですか？",
      spot:d => ({startPotBB:24, stacksBB:{SB:d,BB:110,BTN:100}, heroPos:"BTN",
        history:[["SB","bet",d],["BB","raise",48]], projection:[["BTN","call",48]]})
    },
    {
      id:"layered-ev", title:"メインとサイドで異なるEQT", kind:"callEV", seat:"SB", depths:[10,30], alternatives:[-28,20],
      question:"メインとサイドの取り分をそれぞれ計算すると、BTNのコールEVは何BBですか？",
      spot:d => ({startPotBB:30, stacksBB:{SB:d,BB:100,BTN:100}, heroPos:"BTN",
        history:[["SB","bet",d],["BB","raise",60]], projection:[["BTN","call",60]],
        equities:[{seats:["SB","BB","BTN"],equity:0.20},{seats:["BB","BTN"],equity:0.50}]})
    },
    {
      id:"folded-chips", title:"途中で降りた席のチップ", kind:"eligiblePot", seat:"BTN", depths:[24,42], alternatives:[72,108],
      question:"BTNがオールインし、SBがフォールドしてBBがコールすると、BTNが争えるポットは何BBですか？",
      spot:d => ({startPotBB:24, stacksBB:{SB:100,BB:90,BTN:d}, heroPos:"BTN", targetPos:"BTN",
        history:[["SB","bet",12],["BB","call",12]], projection:[["BTN","raise",d],["SB","fold"],["BB","call",d-12]]})
    },
    {
      id:"three-way-refund", title:"3人オールインの返却額", kind:"refund", seat:"BTN", depths:[28,44], alternatives:[0,48],
      question:"最後にBTNが手元の全額をコールすると、BBが出したチップのうち何BBがBBに返りますか？",
      spot:d => ({startPotBB:18, stacksBB:{SB:12,BB:60,BTN:d}, heroPos:"BTN", targetPos:"BB",
        history:[["SB","bet",12],["BB","raise",60]], projection:[["BTN","call",d]]})
    },
    {
      id:"pair-effective", title:"3人の卓で相手別に見る有効スタック", kind:"effective", seat:"BTN", depths:[45,105], alternatives:[15,105],
      question:"フロップ開始時にBTNとBBの2人が互いに争える有効スタックは何BBですか？",
      spot:d => ({startPotBB:18, stacksBB:{SB:15,BB:75,BTN:d}, heroPos:"BTN", opponentPos:"BB",
        history:[["SB","check"],["BB","check"]]})
    },
    {
      id:"raised-price", title:"先にベットしてからレイズに直面", kind:"requiredEquity", seat:"BB", depths:[36,84], alternatives:[33.33,43.75],
      question:"SBがここでフォールドする場合と比較して、追加コールの損益分岐EQTは？",
      spot:d => ({startPotBB:24, stacksBB:{SB:100,BB:d}, heroPos:"SB",
        history:[["SB","bet",12],["BB","raise",d]], projection:[["SB","call",d-12]]})
    }
  ];

  function prepareSpot(spec) {
    const remaining = {...spec.stacksBB};
    function move([pos, action, amountBB]) {
      const result = {pos, action};
      if (amountBB !== undefined) {
        result.amountBB = amountBB;
        remaining[pos] -= amountBB;
        if (remaining[pos] === 0) result.allIn = true;
      }
      return result;
    }
    return {...spec, street:"フロップ", history:spec.history.map(move),
      projection:(spec.projection || []).map(move), equities:spec.equities || []};
  }

  const number = n => String(Number(n.toFixed(2)));
  const signed = n => (n > 0 ? "+" : "") + number(n);
  const jp = {check:"チェック", bet:"ベット", call:"コール", raise:"レイズ", fold:"フォールド"};

  function situation(spot) {
    const parts = ["開始ポットはその時点の全参加者が争えます。レーキはゼロです。"];
    if (spot.projection.length) {
      const moves = spot.projection.map(a => a.pos+"が"+(a.amountBB ? "追加"+a.amountBB+"BBを" : "")+
        jp[a.action]+(a.allIn ? "（オールイン）" : ""));
      parts.push("計算で仮定する続きは「"+moves.join(" → ")+"」です。");
    }
    if (spot.equities.length) {
      const givens = spot.equities.map(e => e.seats.join("・")+"で争う分は"+number(e.equity*100)+"%");
      parts.push("この問題で与える"+spot.heroPos+"のEQT（引き分けを含む取り分）は、"+givens.join("、")+"です。コール後の追加ベットはありません。");
    }
    return parts.join("");
  }

  function compute(kind, spot) {
    const hero = spot.heroPos;
    const paid = Object.fromEntries(Object.keys(spot.stacksBB).map(pos => [pos, 0]));
    const folded = [];
    for (const move of [...spot.history, ...spot.projection]) {
      paid[move.pos] += move.amountBB || 0;
      if (move.action === "fold") folded.push(move.pos);
    }
    const {pots, refundsBB} = settleStackPots(spot.startPotBB, paid, folded);
    const potFor = seat => pots.filter(p => p.eligible.includes(seat)).reduce((sum,p) => sum+p.amountBB, 0);
    const behind = seat => spot.stacksBB[seat] - paid[seat] + (refundsBB[seat] || 0);
    const call = spot.projection.filter(a => a.pos === hero).reduce((sum,a) => sum+(a.amountBB || 0), 0);
    const layers = pots.map((p,i) => (pots.length===1 ? "ポット" : i===0 ? "メイン" : "サイド")+" "+
      p.amountBB+"BB（"+p.eligible.join("・")+"）").join("、");
    const returned = Object.entries(refundsBB).map(([p,n]) => p+"に"+n+"BBを返します。").join("");
    const ledger = layers+"。"+returned;
    let value, explanation, unit = "BB";

    if (kind === "callEV") {
      const terms = pots.filter(p => p.eligible.includes(hero)).map(p => {
        const model = spot.equities.find(e => e.seats.length === p.eligible.length && p.eligible.every(pos => e.seats.includes(pos)));
        return {pot:p.amountBB, equity:model.equity};
      });
      value = terms.reduce((sum,t) => sum+t.equity*t.pot, 0) - call;
      const formula = terms.map(t => number(t.equity*100)+"% × "+t.pot).join(" ＋ ");
      explanation = ledger+" コールEVは "+formula+" − "+call+" ＝ "+signed(value)+"BB です。";
      if (value > 1e-9) explanation += "この前提ならコールで取り分が増えます。";
      else if (value < -1e-9) explanation += "この前提ならフォールドの0BBが上回ります。";
      else explanation += "フォールドの0BBと同じ期待値です。";
    } else if (kind === "requiredEquity") {
      const eligible = potFor(hero);
      unit = "%";
      value = 100*call/eligible;
      explanation = ledger+" 現時点からの追加額 "+call+"BB を、コール後に争える "+eligible+"BB で割ります。損益分岐EQTは "+
        call+" ÷ "+eligible+" ＝ "+number(value)+"% です。";
    } else if (kind === "refund") {
      value = refundsBB[spot.targetPos] || 0;
      explanation = ledger+" 他の席が合わせた最大額を超える "+value+"BB は対戦相手と争うチップに含まれません。";
    } else if (kind === "eligiblePot") {
      value = potFor(spot.targetPos);
      explanation = ledger+" "+spot.targetPos+"に獲得資格がある合計は "+value+"BB です。"+
        (folded.length ? "降りた"+folded.join("・")+"がすでに入れた分もポットに残っています。" : "");
    } else if (kind === "sidePot") {
      value = pots[1].amountBB;
      explanation = ledger+" ショートスタックが出した "+paid.SB+"BB を超えた2人分がサイドに入るので、2 × ("+
        paid.BB+" − "+paid.SB+") ＝ "+value+"BB です。";
    } else {
      const other = spot.opponentPos;
      const next = kind === "nextSPR";
      const a = next ? behind(hero) : spot.stacksBB[hero];
      const b = next ? behind(other) : spot.stacksBB[other];
      const effective = Math.min(a,b);
      explanation = hero+"の "+a+"BB と "+other+"の "+b+"BB のうち、小さい "+effective+"BB がこの2人の有効スタックです。";
      value = effective;
      if (kind !== "effective") {
        const pot = next ? potFor(hero) : spot.startPotBB;
        unit = "";
        value = effective/pot;
        explanation += (next ? "コール後" : "フロップ開始時")+"のポットは "+pot+"BB、SPRは "+effective+" ÷ "+pot+" ＝ "+number(value)+" です。";
      }
    }
    return {value:Number(value.toFixed(8)), explanation, unit};
  }

  return pairs.flatMap(pair => {
    const versions = pair.depths.map(depth => {
      const spot = prepareSpot(pair.spot(depth));
      return {depth, spot, ...compute(pair.kind, spot)};
    });
    const answers = [...new Set([...versions.map(v => v.value), ...pair.alternatives])].sort((a,b) => a-b);
    return versions.map((v,i) => ({
      id:pair.id+(i===0 ? "-short" : "-deep"), pairId:pair.id, theme:"stack",
      title:pair.title, kind:pair.kind, changedSeat:pair.seat, depthBB:v.depth, spot:v.spot,
      situation:situation(v.spot), question:pair.question,
      choices:answers.map(x => ({id:String(x), label:(pair.kind==="callEV" ? signed(x) : number(x))+v.unit})),
      correctId:String(v.value), answerValue:v.value, unit:v.unit, explanation:v.explanation
    }));
  });
})();

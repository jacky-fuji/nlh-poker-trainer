/* A table renders only the public snapshots supplied by the offline controller. */
var FreePlayUI = (function(){
  "use strict";
  const streets = {preflop:"プリフロップ",flop:"フロップ",turn:"ターン",river:"リバー"};
  const actions = {fold:"フォールド",check:"チェック",call:"コール",raise:"レイズ",nonraise:"レイズしない",bet:"ベット"};
  const labels = {supported:"参照内",mixed:"混合戦略の選択",deviation:"参照から外れた選択",uncovered:"比較対象外"};
  const suits = {"♠":"スペード","♥":"ハート","♦":"ダイヤ","♣":"クラブ"};
  const format = new Intl.NumberFormat("ja-JP",{maximumFractionDigits:2});
  const remembered = new Set();
  let latest, commands, decisionKey, raiseOpen = false, raiseValue = "";
  let historyKey, onlyStars = false, historyOrder = "recent", handCount = 20, lossCount = 5;
  let rangePos = "BTN", rangeCell = null, rangeFill = "actual", lastRangesData = null;
  let replayKey, frameIndex = 0, requestedFrame = null;
  let renderedPage, restoreFocus = "", reviewOrigin = null, returnToOrigin = false;
  // Action playback: the committed state is final, but the table steps
  // through the frames one action at a time so the player can follow how
  // the action went around before their turn.
  let animTimer = null, animKey = null, animIndex = 0, animTarget = 0, animStepMs = 500;

  const soundKey = "nlh-poker-trainer.table-sound";
  let soundEnabled = false, audio = null, pendingSound = null, soundGeneration = 0;
  const voices = new Set();
  try { soundEnabled = localStorage.getItem(soundKey) === "on"; } catch {}

  function silence(){
    soundGeneration++;
    pendingSound = null;
    for(const voice of voices) voice.stop();
    voices.clear();
  }
  function unlock(){
    if(!soundEnabled) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if(!Audio) return;
      if(!audio) audio = new Audio();
      if(audio.state !== "running") return audio.resume().catch(()=>{});
    } catch {}
  }
  function pulse(time,frequency,endFrequency,length,volume,wave){
    const voice=audio.createOscillator(), gain=audio.createGain();
    voice.type=wave;
    voice.frequency.setValueAtTime(frequency,time);
    voice.frequency.exponentialRampToValueAtTime(endFrequency,time+length);
    gain.gain.setValueAtTime(0.0001,time);
    gain.gain.exponentialRampToValueAtTime(volume,time+0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001,time+length);
    voice.connect(gain); gain.connect(audio.destination);
    voices.add(voice);
    voice.onended=()=>{voices.delete(voice);voice.disconnect();gain.disconnect();};
    voice.start(time);voice.stop(time+length);
  }
  function cue(type,time){
    if(type==="turn"){
      pulse(time,720,720,0.055,0.065,"sine");
      pulse(time+0.085,940,940,0.065,0.065,"sine");
    }else if(type==="check"){
      for(const offset of [0,0.09]) pulse(time+offset,330,95,0.043,0.16,"triangle");
    }else{
      for(const offset of [0,0.035,0.078]){
        pulse(time+offset,1950,1350,0.032,0.07,"triangle");
        pulse(time+offset,3070,2540,0.021,0.03,"sine");
      }
    }
  }
  function soundButton(){
    const b=btn("効果音 "+(soundEnabled?"オン":"オフ"),()=>{
      silence();soundEnabled=!soundEnabled;
      try { localStorage.setItem(soundKey,soundEnabled?"on":"off"); } catch {}
      unlock();paint();
    },{id:"fpSound"});
    b.setAttribute("aria-pressed",String(soundEnabled));
    return b;
  }
  function prepareSound(name){
    silence();
    if(!soundEnabled) return;
    pendingSound={name,previous:latest?.table,session:latest?.session?.id,ready:unlock()};
  }
  async function soundOnCommit(m){
    if(!pendingSound || m.busy) return;
    const {name,previous,session,ready}=pendingSound;
    const generation=soundGeneration;
    pendingSound=null;
    if(ready) await ready;
    const hand=m.table;
    if(generation!==soundGeneration || !audio || audio.state!=="running" || document.hidden || m.error || m.screen!=="table" || !hand) return;
    const same=previous?.number===hand.number && session===m.session.id;
    let moves=[];
    if(name==="act"){
      if(!same || hand.history.length<=previous.history.length) return;
      moves=hand.history.slice(previous.history.length);
    }else if(name==="start" || name==="next") moves=hand.history;
    // CPUs settle in one transaction. Keep the player's action and the last
    // audible opponent action so a whole street does not delay the turn alert.
    const audible=moves.filter(e=>["raise","call","check"].includes(e.type));
    const cues=[audible.find(e=>e.seat===0),audible.filter(e=>e.seat!==0).at(-1)].filter(Boolean);
    let time=audio.currentTime+0.01;
    for(const move of cues){cue(move.type,time);time+=0.15;}
    if(!hand.done && hand.actor===0) cue("turn",time);
  }
  if(typeof document.addEventListener==="function") document.addEventListener("visibilitychange",()=>{
    if(document.hidden) silence();
  });

  function el(tag, cls, text){
    const node = document.createElement(tag);
    if(cls) node.className = cls;
    if(text !== undefined) node.textContent = text;
    return node;
  }
  function identified(node,id){ node.id=id; return node; }
  function note(text){ return el("p","fp-note",text); }
  function num(n){ return format.format(n); }
  function bb(chips){ return num(chips/2)+" BB"; }
  function net(value){
    if(!value) return "±0 BB";
    const magnitude = Math.abs(value);
    const shown = magnitude<.01?"0.01 BB未満":num(magnitude)+" BB";
    return (value>0?"+":"−")+shown;
  }
  function bbLoss(value){ return value>0 && value<.01?"0.01 BB未満":num(value)+" BB"; }
  function percent(count,total){ return total?num(Math.round(1000*count/total)/10)+"%":"—"; }
  function btn(text,click,{id,cls,disabled,action,label}={}){
    const b=el("button",cls||"fp-button",text); b.type="button";
    if(id) b.id=id;
    if(action){b.dataset.fpAction=action;if(!id)b.id="fpAct-"+action;}
    if(label) b.setAttribute("aria-label",label);
    b.disabled=Boolean(disabled);
    if(click) b.onclick=()=>{if(b.isConnected && !b.disabled) click();};
    return b;
  }
  function command(name,...args){
    if(latest.busy || typeof commands[name]!=="function") return;
    if(["act","next","start","resume"].includes(name)) prepareSound(name);
    else silence();
    commands[name](...args);
  }
  function group(label,cls="fp-controls"){
    const g=el("div",cls); g.setAttribute("role","group");g.setAttribute("aria-label",label);return g;
  }
  function disclosure(key,title,children){
    const d=el("details","fp-disclosure");
    d.dataset.fpDisclosure=key;
    d.open=remembered.has(key);
    const summary=el("summary","",title);d.append(summary,...children);
    d.addEventListener("toggle",()=>{
      if(!d.isConnected) return;
      if(d.open) remembered.add(key); else remembered.delete(key);
    });
    return d;
  }
  function dateLabel(time){
    const d=new Date(time);
    return time && Number.isFinite(d.getTime()) ? d.toLocaleString("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}) : "";
  }
  function card(value){
    const suit=value.slice(-1), rank=value.slice(0,-1);
    const c=el("span","fp-card"+(suit==="♥"||suit==="♦"?" fp-red":""));
    c.setAttribute("aria-label",rank+" "+(suits[suit]||suit));
    c.append(el("b","",rank),el("span","",suit));return c;
  }
  function cards(values,cls="",id=""){
    const row=el("span","fp-cards "+cls);if(id) row.id=id;
    for(const value of values) row.append(card(value));
    return row;
  }
  function describeMove(event,v){
    if(event.type==="street") return streets[event.street]+"　"+(event.cards||[]).join(" ");
    const seat=v.seats[event.seat], pos=seat?(seat.pos+(event.seat===0?"（あなた）":"")):"";
    if(event.type==="blind") return pos+"　ブラインド "+bb(event.amount);
    if(event.type==="refund") return pos+"　未コール分の返却 "+bb(event.amount);
    if(event.type==="award") return pos+"　獲得 "+bb(event.amount);
    if(event.type==="raise") return pos+"　"+(event.allIn?"オールイン":event.opening?"ベット":"レイズ")+" "+bb(event.to)+(event.opening?"":" まで");
    if(event.type==="call") return pos+"　"+(event.allIn?"全額コール":"コール")+" "+bb(event.amount);
    return pos+"　"+(actions[event.type]||event.type);
  }
  function logList(events,v){
    const list=el("ol","fp-log");
    for(const event of events) list.append(el("li","",describeMove(event,v)));
    return list;
  }
  function star(number,active,id){
    const b=btn(active?"★ 星付き":"☆ 星を付ける",()=>command("star",number),
      {id,cls:"fp-button fp-star",disabled:latest.busy,label:active?"このハンドの星を外す":"このハンドに星を付ける"});
    b.setAttribute("aria-pressed",String(Boolean(active)));return b;
  }
  function table(v,live){
    const wrap=el("div","fp-table-wrap");
    if(live){ wrap.id="fpTable";wrap.dataset.street=v.street;wrap.dataset.hand=v.number; }
    const title=el("div","fp-table-title");
    const number=el(live?"h2":"h3","","第"+num(v.number)+"ハンド");
    if(live) number.id="fpHandNumber";
    title.append(number,el("span","fp-street",streets[v.street]+(v.done?" 終了":"")));
    const felt=el("div","fp-felt"+(v.done && v.result?.reason==="showdown"?" fp-showdown":""));
    const seatList=el("ol","fp-seats");seatList.setAttribute("aria-label","座席・残りスタック");
    v.seats.forEach((s,index)=>{
      const active=!v.done && index===v.actor && !s.folded && !s.sittingOut;
      const li=el("li","fp-seat fp-seat-"+index+(index===0?" fp-hero":"")+(s.folded||s.sittingOut?" fp-out":"")+(active?" fp-active":""));
      li.dataset.fpSeat=index;
      const p=el("span","fp-seat-pos",s.pos||"—");
      p.prepend(el("small","fp-owner",index===0?"自分":"CPU"+index));
      if(index===v.button){const dealer=el("span","fp-dealer","D");dealer.title="ディーラー";p.append(dealer);}
      const status=s.sittingOut?"離席":s.folded?"フォールド":s.allIn && !v.done?"全額":active?"手番":"";
      const desc=[index===0?"あなた":(latest.profiles?.[index]?.label||"CPU"),s.pos, "残り "+bb(s.stack)];
      if(status) desc.push(status);
      if(s.streetBet && !v.done) desc.push("このストリートに出しているチップ "+bb(s.streetBet));
      li.setAttribute("aria-label",desc.join("、"));
      li.append(p,el("span","fp-stack",bb(s.stack)));
      if(s.sittingOut || s.folded || s.allIn && !v.done) li.append(el("small","fp-seat-state",status));
      // The controller only ever puts cards in a seat when they are public
      // (showdown) or when the frame is a study replay with all cards known.
      if(index!==0 && s.cards?.length)
        li.append(cards(s.cards,"fp-shown-cards"));
      seatList.append(li);
    });
    // Chips in front of each seat for this street's bets, so who bet what
    // is visible at a glance. The latest action also gets its plain name
    // (ベット / レイズ / コール / チェック / オールイン) as a badge.
    const bets=el("div","fp-bets");
    if(!v.done){
      const lastBySeat=new Map(); let latestSeat=-1, latestEvent=null;
      for(const e of v.history){
        if(e.street!==v.street || e.seat==null) continue;
        if(["raise","call","check"].includes(e.type)){ lastBySeat.set(e.seat,e); latestSeat=e.seat; latestEvent=e; }
      }
      const word=e=>e.type==="raise"?(e.opening?"ベット":"レイズ"):e.type==="call"?(e.allIn?"オールイン":"コール"):"チェック";
      v.seats.forEach((s,index)=>{
        if(s.folded || s.sittingOut) return;
        const ev=lastBySeat.get(index);
        if(s.streetBet>0){
          const chip=el("div","fp-bet fp-bet-"+index+(index===latestSeat?" fp-bet-latest":""));
          chip.append(el("span","fp-chip"),el("span","fp-bet-amount",bb(s.streetBet)));
          if(index===latestSeat && ev) chip.append(el("span","fp-bet-action",word(ev)));
          bets.append(chip);
        }else if(index===latestSeat && ev && ev.type==="check"){
          const chip=el("div","fp-bet fp-bet-"+index+" fp-bet-latest");
          chip.append(el("span","fp-bet-action","チェック"));
          bets.append(chip);
        }
      });
    }
    const center=el("div","fp-center");
    // After settlement the displayed pot is the contested pots only (the
    // engine's result.pot). Uncalled refunds were never part of a pot —
    // they go straight back to the bettor — so adding them in made the
    // table's numbers stop adding up against the stacks and the ポットの
    // 精算 breakdown. (An earlier change showed the gross total; reverted.)
    const potTotal=v.done && v.result?v.result.pot:v.pot;
    const pot=el("strong","fp-pot","ポット "+bb(potTotal));
    if(live) pot.id="fpPot";
    const board=cards(v.board,"fp-board",live?"fpBoard":"");
    board.setAttribute("aria-label",v.board.length?"ボード "+v.board.join(" "):"ボード未配布");
    for(let i=v.board.length;i<5;i++){ const blank=el("span","fp-empty-card");blank.setAttribute("aria-hidden","true");board.append(blank); }
    center.append(pot,board);
    const hero=el("div","fp-hole");
    hero.append(el("b","","あなた（"+v.seats[0].pos+"）"), cards(v.seats[0].cards,"fp-hero-cards",live?"fpHeroCards":""));
    felt.append(seatList,center,bets);
    wrap.append(title,felt,hero);
    return wrap;
  }
  function result(v){
    const r=v.result, hero=v.seats[0];
    const panel=identified(el("div","fp-result"),"fpResult");panel.setAttribute("role","status");
    const winners=v.seats.filter((_,i)=>r.payouts[i]>0).map(s=>s.pos+(s.index===0?"（あなた）":""));
    panel.append(el("strong","","このハンドの収支 "+net((hero.stack-hero.start)/2)),
      el("span","", (r.reason==="showdown"?"ショーダウン":"フォールドで決着")+"　獲得 "+winners.join("・")),
      note("スタックは次のハンドに引き継がれます（キャッシュゲーム形式）。振り返りで参照モデルと比較されるのは、全員が100 BBで開始したハンドだけです。"));
    if(r.pots.length>1 || r.pots.some(p=>p.winners.length>1) || r.refunds.some(n=>n>0)){
      const lines=r.pots.map((p,i)=>el("p","", (i?"サイドポット "+i:"メインポット")+"　"+bb(p.amount)+" → "+
        p.winners.map(index=>v.seats[index].pos+" "+bb(p.awards[index])).join("・")));
      r.refunds.forEach((n,i)=>{if(n) lines.push(el("p","",v.seats[i].pos+"へ未コールの "+bb(n)+" を返却"));});
      panel.append(disclosure("settlement-"+v.number,"ポットの精算",lines));
    }
    return panel;
  }
  function raiseForm(v,legal){
    const form=identified(el("form","fp-raise-form"),"fpRaiseForm");
    const isBet=!v.currentBet;
    const input=identified(el("input"),"fpRaiseTo");input.type="number";input.inputMode="decimal";
    input.min=String(legal.minTo/2); input.max=String(legal.maxTo/2);input.step="0.5";
    input.required=true;input.value=raiseValue;
    const label=el("label","","このストリートの合計額（BB）");label.htmlFor=input.id;
    const submit=btn(isBet?"ベットする":"レイズする",null,{id:"fpSubmitRaise",cls:"fp-button fp-primary"});submit.type="submit";
    const field=el("div","fp-raise-field");field.append(input,submit);
    const limits=note("合計 "+bb(legal.minTo)+" ～ "+bb(legal.maxTo)+"、0.5 BB刻み");
    limits.id="fpRaiseLimits";input.setAttribute("aria-describedby",limits.id);
    function validate(){
      const half=2*input.valueAsNumber;
      submit.disabled=latest.busy || !input.value || !Number.isInteger(half) || half<legal.minTo || half>legal.maxTo;
    }
    const unopened=v.street==="preflop" && !v.history.some(e=>e.type==="raise" && e.street==="preflop");
    const sizes=unopened ? [["",5],["",6]] : v.currentBet ?
      [["2.5倍",2.5*v.currentBet],["3倍",3*v.currentBet]] :
      [["1/3ポット",v.pot/3],["1/2ポット",v.pot/2],["2/3ポット",2*v.pot/3]];
    const presets=identified(group("ベット額の入力候補","fp-presets"),"fpRaisePresets");
    const seen=new Set();
    for(const [caption,raw] of sizes){
      const rounded=Math.round(raw), target=Math.max(legal.minTo,Math.min(legal.maxTo,rounded));
      if(seen.has(target)) continue;
      seen.add(target);
      const name=rounded<legal.minTo?"最小":rounded>legal.maxTo?"上限":caption;
      const b=btn((name?name+" ":"")+bb(target),()=>{
        input.value=String(target/2);raiseValue=input.value;validate();
      },{disabled:latest.busy});
      b.dataset.fpPreset=String(target/2);presets.append(b);
    }
    input.oninput=()=>{raiseValue=input.value;validate();};
    form.onsubmit=e=>{
      e.preventDefault();if(!form.isConnected)return;validate();
      if(!submit.disabled){raiseOpen=false;command("act",{type:"raise",to:2*input.valueAsNumber});}
    };
    validate();form.append(presets,label,field,limits);return form;
  }
  function actionControls(v){
    const controls=identified(group("あなたのアクション","fp-actions"),"fpActions");
    if(latest.animating){
      controls.append(note("アクションを表示しています…"),
        btn("表示をスキップ",()=>skipAnim(),{id:"fpSkipAnim",cls:"fp-button"}));
      return controls;
    }
    if(v.done) return controls;
    const key=[latest.session.id,v.number,v.street,v.history.length,v.actor].join("-");
    if(key!==decisionKey){ decisionKey=key;raiseOpen=false;raiseValue=""; }
    if(v.actor!==0){ controls.append(note((v.seats[v.actor]?.pos||"CPU")+" の手番"));return controls; }
    const l=v.legal, locked=latest.busy;
    const caption=el("p","fp-turn",v.seats[0].pos+"（あなた）の手番");
    const row=group("可能な選択","fp-action-row");
    if(l.fold) row.append(btn("フォールド",()=>command("act",{type:"fold"}),{action:"fold",disabled:locked}));
    if(l.check) row.append(btn("チェック",()=>command("act",{type:"check"}),{action:"check",disabled:locked}));
    if(l.call>0) row.append(btn((l.call===v.seats[0].stack?"全額コール ":"コール ")+bb(l.call),
      ()=>command("act",{type:"call"}),{action:"call",disabled:locked,cls:"fp-button fp-call"}));
    if(l.raise && l.minTo<l.maxTo){
      const b=btn(v.currentBet?"レイズ額":"ベット額",()=>{
        raiseOpen=!raiseOpen;if(!raiseValue)raiseValue=String(l.minTo/2);
        paint();
      },{action:"raise",disabled:locked,cls:"fp-button fp-primary"});
      b.setAttribute("aria-expanded",String(raiseOpen));b.setAttribute("aria-controls","fpRaiseForm");row.append(b);
    }
    if(l.raise) row.append(btn("オールイン 計"+bb(l.maxTo),()=>command("act",{type:"raise",to:l.maxTo}),
      {action:"allin",disabled:locked,cls:"fp-button fp-shove",label:"合計 "+bb(l.maxTo)+" へオールイン"}));
    controls.append(caption,row);
    if(raiseOpen && l.raise && l.minTo<l.maxTo) controls.append(raiseForm(v,l));
    return controls;
  }
  function liveTable(m){
    const section=el("section","fp-panel");const v=m.table;
    if(!v){section.append(note("卓を読み込んでいます。"));return section;}
    const tableNode=table(v,true);
    if(m.animating) tableNode.addEventListener("click",()=>skipAnim());
    section.append(tableNode);
    if(v.done) section.append(result(v)); else section.append(actionControls(v));
    const nav=group("対局中の操作");
    if(v.done){
      const heroStack=v.seats[0].stack;
      if(heroStack>=2) nav.append(btn("次のハンド",()=>command("next"),{id:"fpNext",cls:"fp-button fp-primary",disabled:m.busy}));
      if(heroStack<200) nav.append(btn(heroStack<2?"リバイ（100 BB）して次のハンド":"100 BBまで追加して次のハンド",
        ()=>command("topup"),{id:heroStack<2?"fpRebuy":"fpTopup",cls:"fp-button"+(heroStack<2?" fp-primary":""),disabled:m.busy}));
      if(v.seats.some(s=>s.stack!==200)) nav.append(btn("全員100 BBで次のハンド",()=>command("resetTable"),
        {id:"fpResetTable",cls:"fp-button",disabled:m.busy}));
    }
    nav.append(star(v.number,m.session.starred,"fpStar"),
      btn("一時停止",()=>command("pause"),{id:"fpPause",disabled:m.busy}));
    if(v.done) nav.append(btn("セッション終了",()=>command("end"),{id:"fpEnd",disabled:m.busy}));
    section.append(nav);
    const events=v.history, recent=events.filter(e=>e.type!=="refund" && e.type!=="award").slice(-3);
    if(recent.length) section.append(note("直近　"+recent.map(e=>describeMove(e,v)).join(" → ")));
    section.append(disclosure("table-log","このハンドのアクション", [logList(events,v)]));
    const opponents=v.seats.slice(1).map(s=>{
      const profile=m.profiles?.[s.index];
      return el("p","","CPU"+s.index+"（"+s.pos+"）　"+(profile?.label||"CPU")+(profile?.description?"　"+profile.description:""));
    });
    section.append(disclosure("opponents","卓のCPUとルール", [note("ブラインド 0.5 / 1 BB・レーキ0。スタックはハンドをまたいで引き継がれ、精算した収支をセッションに通算します。チップが尽きたCPUは次のハンドで100 BBにリロードします。自分のチップはハンドの合間に100 BBまでの追加（リバイ）ができます。"),...opponents]));
    section.append(soundButton());
    return section;
  }
  function lobby(m){
    const section=el("section","fp-panel fp-lobby");
    section.append(el("h2","","6人卓フリープレイ"),note("5人のCPUと1卓で対局します。ブラインドは0.5 / 1 BB。最初のハンドは全員100 BBで始め、スタックはハンドをまたいで引き継がれます。ボタンが移動します。"));
    const active=m.session && m.session.status!=="ended";
    if(active){
      section.append(el("h3","","進行中のセッション"),note("第"+num(m.session.number)+"ハンド・完了 "+num(m.session.completed)+"ハンド・累計 "+net(m.session.net/2)));
      const nav=group("セッションの操作");
      nav.append(btn("卓に戻る",()=>command("resume"),{id:"fpResume",cls:"fp-button fp-primary",disabled:m.busy}),
        btn("完了ハンドを振り返る",()=>command("review",m.session.id),{id:"fpOpenReview",disabled:m.busy}));
      section.append(nav);
    }else{
      section.append(btn("対局を始める",()=>command("start"),{id:"fpStart",cls:"fp-button fp-primary",disabled:m.busy}));
    }
    section.append(soundButton());
    section.append(btn("オープンレンジ実態",()=>command("ranges"),{id:"fpOpenRanges",disabled:m.busy}));
    section.append(el("h3","fp-subheading","終了したセッション"));
    if(!m.sessions?.length){section.append(note("終了したセッションのハンドと成績がここに残ります。"));return section;}
    const list=el("ul","fp-list");
    for(const s of m.sessions){
      const li=el("li");const b=btn(dateLabel(s.startedAt)+"　"+num(s.completed??s.number)+"ハンド　"+net(s.net/2),()=>command("review",s.id),{cls:"fp-history-link",disabled:m.busy});
      b.dataset.fpSession=s.id;li.append(b);list.append(li);
    }
    section.append(list);return section;
  }
  function statValue(item){
    return item && item.opportunities ? percent(item.count,item.opportunities)+"（"+num(item.count)+"/"+num(item.opportunities)+"）" : "—（0/0）";
  }
  function openHand(number,step,origin){
    returnToOrigin=false;
    reviewOrigin={session:latest.session.id,id:origin,scroll:window.scrollY};
    requestedFrame={session:latest.session.id,number,step:step??0};
    command("detail",number);
  }
  function netChart(hands){
    const ordered=hands.slice().sort((a,b)=>a.number-b.number);
    let total=0, low=0, high=0;
    const points=[{hand:0,value:0}];
    for(const hand of ordered){
      total+=hand.net/2;low=Math.min(low,total);high=Math.max(high,total);
      points.push({hand:hand.number,value:total});
    }
    const last=points.at(-1).hand;
    const figure=identified(el("figure","fp-net-chart"),"fpNetChart");
    figure.append(el("figcaption","","累積収支の推移"));
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 320 96");svg.setAttribute("role","img");
    svg.setAttribute("aria-label","横軸は完了ハンド数、縦軸は累積収支（BB）。0 BBから第"+last+"ハンドで"+net(total)+"。最低 "+net(low)+"、最高 "+net(high)+"。");
    function draw(tag,attrs,content){
      const node=document.createElementNS(svg.namespaceURI,tag);
      for(const [name,value] of Object.entries(attrs)) node.setAttribute(name,String(value));
      if(content!==undefined) node.textContent=content;
      svg.append(node);
    }
    const bottom=high===low?-1:low, top=high===low?1:high;
    const x=hand=>52+256*hand/last, y=value=>11+59*(top-value)/(top-bottom);
    for(const tick of new Set([bottom,top,0])){
      draw("line",{x1:50,x2:309,y1:y(tick),y2:y(tick),class:tick===0?"fp-axis-zero":"fp-axis"});
      const closeLabel=tick===0 && tick!==bottom && tick!==top && Math.min(Math.abs(y(tick)-y(bottom)),Math.abs(y(tick)-y(top)))<12;
      if(!closeLabel) draw("text",{x:46,y:y(tick)+3,"text-anchor":"end"},num(tick));
    }
    draw("text",{x:52,y:89},"0");
    draw("text",{x:308,y:89,"text-anchor":"end"},num(last)+" ハンド");
    // Preserve both extremes in each horizontal pixel column on long sessions.
    const plotted=[];
    let column=-1, extrema=[];
    function flush(){
      if(!extrema.length)return;
      plotted.push(...[...new Set(extrema)].sort((a,b)=>a.hand-b.hand));
    }
    for(const p of points){
      const col=Math.floor(x(p.hand));
      if(col!==column){flush();extrema=[p,p];column=col;}
      if(p.value<extrema[0].value) extrema[0]=p;
      if(p.value>extrema[1].value) extrema[1]=p;
    }
    flush();
    if(plotted[0].hand!==0) plotted.unshift(points[0]);
    if(plotted.at(-1).hand!==last) plotted.push(points.at(-1));
    const line=plotted.map(p=>x(p.hand).toFixed(2)+","+y(p.value).toFixed(2)).join(" ");
    draw("polyline",{points:line,fill:"none",class:"fp-net-line"});
    draw("circle",{cx:x(last),cy:y(total),r:2.6,class:"fp-net-point"});
    figure.append(svg,note("単位 BB　最低 "+net(low)+"・最高 "+net(high)+"・最新 "+net(total)));
    return figure;
  }
  function summaryPanel(m){
    const panel=identified(el("section","fp-panel"),"fpSummary");panel.append(el("h3","","セッション成績"));
    const sum=m.summary;
    if(!sum){
      panel.append(note(m.progress?"集計中 "+num(m.progress.done)+" / "+num(m.progress.total):"完了ハンドの成績を集計しています。"));
      if(m.progress) panel.append(btn("集計を中断して一覧へ",()=>commands.cancelReview(),{id:"fpCancelReview"}));
      return panel;
    }
    const st=sum.stats,c=sum.coverage;
    const line=el("p","fp-summary-net",num(st.hands)+"ハンド　収支 "+net(st.netBB));panel.append(line);
    const stats=el("dl","fp-stat-list");
    for(const [key,name] of [["vpip","VPIP"],["pfr","PFR"],["threeBet","3ベット"]]){
      const div=el("div");div.append(el("dt","",name),el("dd","",statValue(st[key])));stats.append(div);
    }
    panel.append(stats);
    panel.append(note("括弧内は回数／機会。VPIPは自分からチップを出せた手、PFRはレイズできた手、3ベットは最初のレイズにリレイズできた手を数えます。"));
    if(m.hands?.length) panel.append(netChart(m.hands));
    const positions=el("ul","fp-position-stats");
    for(const [pos,p] of Object.entries(sum.byPosition||{})){
      const li=el("li");
      li.append(el("strong","",pos+"　"+num(p.hands)+"ハンド　"+net(p.netBB)),
        el("span","","VPIP "+statValue(p.vpip)+" ・ PFR "+statValue(p.pfr)+" ・ 3ベット "+statValue(p.threeBet)));
      positions.append(li);
    }
    panel.append(disclosure("positions","ポジション別の成績",[positions]));
    panel.append(el("h4","fp-subheading","判断の振り返り"));
    if(!c || !c.total){panel.append(note("完了したハンドであなたが選んだアクションを集計します。"));return panel;}
    panel.append(el("p","","参照と照合 "+num(c.compared)+" / "+num(c.total)+"判断。RFI "+num(c.rfi)+"件、ポストフロップ "+num(c.postflop)+
      "件（うち両者一様レンジのリバー参考 "+num(c.neutralRiver||0)+"件）。比較対象外 "+num(c.uncovered)+"件。"),
      el("p","","参照から外れた選択 "+num(c.deviations)+"件。混合戦略の選択 "+num(c.mixed)+"件。"));
    if(sum.causes?.length || sum.reasons?.length){
      const report=el("ul","fp-report-list");
      for(const row of sum.causes||[]) report.append(el("li","","参照からの逸脱　"+row.cause+"　"+num(row.count)+"件"));
      for(const row of sum.reasons||[]) report.append(el("li","","比較対象外　"+row.scope+"　"+num(row.count)+"件"));
      panel.append(disclosure("assessment-reasons","原因と比較対象外の内訳",[report]));
    }
    panel.append(el("h4","fp-subheading","モデルで比較できたEV差"));
    panel.append(note("同じ判断条件でモデルが示す選択との差をBBで比較します。EVを算出できた判断は "+num(c.withEV)+"件です。"));
    if(!sum.losses?.length){panel.append(note(c.withEV?"算出できた範囲では、正のEV差はありません。":"数値比較できる判断はまだありません。"));return panel;}
    panel.append(note("差が大きい順に、該当した判断を開けます。"));
    const ranking=el("ol","fp-list fp-losses");
    for(const loss of sum.losses.slice(0,lossCount)){
      const li=el("li");
      const id="fpLoss-"+loss.number+"-"+loss.actionIndex;
      const b=btn("第"+num(loss.number)+"ハンド　"+loss.position+"・"+streets[loss.street]+"　差 "+bbLoss(loss.lossBB),
        ()=>openHand(loss.number,loss.actionIndex+1,id),{id,cls:"fp-history-link",disabled:m.busy});
      b.append(el("span","fp-history-amounts",loss.scope));
      b.dataset.fpLoss=loss.number;li.append(b);ranking.append(li);
    }
    panel.append(ranking);
    if(sum.losses.length>lossCount) panel.append(btn("続きを表示",()=>{lossCount+=10;paint();},{id:"fpMoreLosses"}));
    return panel;
  }
  function rangesPanel(m){
    const RANKS=["A","K","Q","J","T","9","8","7","6","5","4","3","2"];
    const panel=identified(el("section","fp-panel"),"fpRanges");
    panel.append(el("h3","","オープンレンジ実態"));
    const data=m.ranges;
    if(data!==lastRangesData){
      lastRangesData=data; rangeCell=null;
      rangePos=OpenRange.POSITIONS.reduce((best,pos)=>data.positions[pos].opportunities>data.positions[best].opportunities?pos:best,"BTN");
    }
    const agg=data.positions[rangePos];
    const chartRow=data.chart?.[rangePos];
    const chartFreq=hk=>{ const v=chartRow && Object.hasOwn(chartRow,hk)?chartRow[hk]:0; return Number.isFinite(v)&&v>=0&&v<=1?v:0; };
    const pct=f=>num(Math.round(1000*f)/10)+"%";
    panel.append(note("対局の全記録から、誰も参加していないポットで最初に判断した局面だけを集計しています（スタックは問いません）。塗りつぶしと罫線で2つの頻度を重ねています（初期表示は 塗り＝あなたの実際のレイズ割合（オレンジ）、罫線＝参照チャート（Sharkling 6-max RFI、100 BB前提）のレイズ頻度）。ボタンで塗りつぶしを切り替えられます。セルの右下の小さい数字は配られた回数、セルを選ぶと内訳が出ます。赤い内枠は大きな食い違いの警告です（チャート0%なのにオープンした手は塗りも赤くなります／チャート100%なのに一度もオープンしていない手）。回数が少ないうちは割合が大きく振れるので、傾向として読んでください。"));
    const fillTabs=group("塗りつぶしの切り替え","fp-range-tabs");
    fillTabs.append(btn("塗り：あなたの実績",()=>{rangeFill="actual";paint();},{cls:"fp-button"+(rangeFill==="actual"?" fp-primary":""),disabled:m.busy}),
      btn("塗り：GTOチャート",()=>{rangeFill="chart";paint();},{cls:"fp-button"+(rangeFill==="chart"?" fp-primary":""),disabled:m.busy}));
    panel.append(fillTabs);
    const tabs=group("ポジション","fp-range-tabs");
    for(const pos of OpenRange.POSITIONS){
      tabs.append(btn(pos+"（"+num(data.positions[pos].opportunities)+"）",()=>{rangePos=pos;rangeCell=null;paint();},
        {cls:"fp-button"+(pos===rangePos?" fp-primary":""),disabled:m.busy}));
    }
    panel.append(tabs);
    if(!agg.opportunities){
      panel.append(note(rangePos+"で、誰も参加していないポットで判断した記録はまだありません。"));
    }else{
      panel.append(el("p","fp-range-summary","機会 "+num(agg.opportunities)+"回　あなたのオープン "+pct(agg.raises/agg.opportunities)
        +"　同じ配布ならチャートは約 "+pct(agg.expected/agg.opportunities)
        +"　（レイズ "+num(agg.raises)+"・コール "+num(agg.calls)+"・フォールド "+num(agg.folds)+"）"));
      const grid=el("div","fp-range-grid");
      for(let i=0;i<13;i++) for(let j=0;j<13;j++){
        const hk=i===j?RANKS[i]+RANKS[j]:(i<j?RANKS[i]+RANKS[j]+"s":RANKS[j]+RANKS[i]+"o");
        const f=chartFreq(hk), cell=agg.cells[hk];
        const actual=cell?cell.raise/cell.n:null;
        const dev=cell?(f===0&&cell.raise>0?"over":(f===1&&cell.raise===0?"missed":null)):null;
        const fillF=rangeFill==="actual"?(actual??0):f;
        const lineF=rangeFill==="actual"?f:actual;
        const b=el("button","fp-range-cell"+(rangeCell===hk?" fp-range-selected":""));
        b.type="button";
        b.style.background=dev==="over"&&rangeFill==="actual"
          ? "rgba(212,58,47,"+Math.max(0.35,fillF*0.92).toFixed(3)+")"
          : rangeFill==="actual"
            ? "rgba(224,123,42,"+(fillF*0.92).toFixed(3)+")"
            : "rgba(20,71,49,"+(fillF*0.82).toFixed(3)+")";
        if(dev) b.style.boxShadow="inset 0 0 0 2px rgba(212,58,47,.95)";
        if(lineF===null) b.style.border="1px solid var(--line)";
        else b.style.border=(lineF>=0.99?3:lineF>0?2:1)+"px solid "
          +(rangeFill==="actual"
            ? "rgba(20,71,49,"+(0.25+0.75*lineF).toFixed(3)+")"
            : "rgba(224,123,42,"+(0.25+0.75*lineF).toFixed(3)+")");
        b.style.color=fillF>=(rangeFill==="actual"?0.55:0.45)?"#f5faf5":"var(--ink)";
        b.append(el("span","fp-range-key",hk));
        if(cell) b.append(el("span","fp-range-n",num(cell.n)));
        b.setAttribute("aria-label",hk+" チャート "+pct(f)+(cell?" あなた "+num(cell.n)+"回中レイズ "+num(cell.raise)+"回":" まだ配られていません"));
        b.onclick=()=>{rangeCell=rangeCell===hk?null:hk;paint();};
        grid.append(b);
      }
      panel.append(grid);
      if(rangeCell){
        const cell=agg.cells[rangeCell], cf=chartFreq(rangeCell);
        const dev=cell?(cf===0&&cell.raise>0?"over":(cf===1&&cell.raise===0?"missed":null)):null;
        const warn=dev==="over"?"⚠ チャートでは範囲外（0%）ですがオープンしています。"
          : dev==="missed"?"⚠ チャートでは常にオープン（100%）ですが、まだオープンしていません。":"";
        panel.append(el("p","fp-range-detail",rangeCell+"　チャート "+pct(cf)+"　あなた "
          +(cell?num(cell.n)+"回中 レイズ "+num(cell.raise)+"・コール "+num(cell.call)+"・フォールド "+num(cell.fold)+"（レイズ "+pct(cell.raise/cell.n)+"）":"まだ配られていません")
          +(warn?"　"+warn:"")));
      }
    }
    panel.append(note("集計 "+num(data.counted)+" ハンド／全記録 "+num(data.totalHands)+" ハンド（先にリンプやレイズがあって対象外 "+num(data.notFirstIn)+" ハンド）。チャートは 100 BB 前提の参考で、深い・浅いスタックの判断も混ざっています。"));
    const nav=group("レンジ表の操作");
    nav.append(btn("対局一覧",()=>command("lobby"),{id:"fpRangesBack",disabled:m.busy}));
    panel.append(nav);
    return panel;
  }
  function historyPanel(m){
    const panel=identified(el("section","fp-panel"),"fpHistory");panel.append(el("h3","","ハンド履歴"));
    const checkbox=identified(el("input"),"fpOnlyStarred");checkbox.type="checkbox";checkbox.checked=onlyStars;
    checkbox.onchange=()=>{onlyStars=checkbox.checked;handCount=20;paint();};
    const label=el("label","fp-filter");label.append(checkbox,"星付きだけ表示");
    const select=identified(el("select"),"fpHistoryOrder");
    for(const [value,title] of [["recent","新しい順"],["pot","ポットが大きい順"]]){
      const option=el("option","",title);option.value=value;select.append(option);
    }
    select.value=historyOrder;select.onchange=()=>{historyOrder=select.value;handCount=20;paint();};
    const field=el("label","fp-history-sort");field.append(el("span","","並び順"),select);
    const filters=el("div","fp-history-filters");filters.append(label,field);panel.append(filters);
    const hands=(m.hands||[]).filter(h=>!onlyStars||h.starred).slice().sort((a,b)=>
      historyOrder==="pot"?(b.pot-a.pot || b.number-a.number):b.number-a.number);
    if(!hands.length){panel.append(note(onlyStars?"星付きのハンドはありません。":"完了したハンドはまだありません。"));return panel;}
    const list=el("ul","fp-list");
    for(const h of hands.slice(0,handCount)){
      const li=el("li");
      const id="fpHistoryHand-"+h.number;
      const b=btn("",()=>openHand(h.number,0,id),{id,cls:"fp-history-link",disabled:m.busy});b.dataset.fpHand=h.number;
      b.append(el("strong","",(h.starred?"★ ":"")+"第"+num(h.number)+"ハンド　"+h.position+" "+h.cards.join(" ")),
        el("span","fp-history-amounts","ポット "+bb(h.pot)+"・収支 "+net(h.net/2)));
      li.append(b);list.append(li);
    }
    panel.append(list);
    if(hands.length>handCount) panel.append(btn("前のハンドをさらに表示",()=>{handCount+=20;paint();},{id:"fpMoreHands"}));
    return panel;
  }
  function audit(d,before){
    const block=el("section","fp-decision");
    block.append(el("h4","","あなたの判断　"+(labels[d.status]||"比較対象外")));
    const name=(type)=>type==="raise" && before.currentBet===0?"ベット":(actions[type]||type);
    const choice=name(d.action.type)+(d.action.type==="raise" && Number.isFinite(d.action.toBB)?" 合計 "+num(d.action.toBB)+" BB":"");
    block.append(el("p","","判断時　"+d.position+"・"+streets[d.street]+(d.board?.length?"　ボード "+d.board.join(" "):"")),
      el("p","","選んだ手　"+choice),el("strong","",d.scope),el("p","",d.reason));
    if(d.reference==="river-neutral")
      block.append(note("両者のハンドを一様レンジと仮定したリバーの参考値です。頻度とEVはこの仮定で計算しています。"));
    if(d.options?.length){
      const list=el("ul","fp-report-list");
      for(const opt of d.options){
        const metrics=[];
        if(Number.isFinite(opt.frequency)) metrics.push(num(100*opt.frequency)+"%");
        if(Number.isFinite(opt.evBB)) metrics.push("EV "+net(opt.evBB));
        list.append(el("li","",name(opt.action)+(Number.isFinite(opt.toBB)?" 合計 "+num(opt.toBB)+" BB":"")+(metrics.length?"　"+metrics.join("・"):"")));
      }
      block.append(list);
    }
    if(Number.isFinite(d.lossBB)) block.append(el("p","","このモデルでのEV差 "+bbLoss(d.lossBB)));
    return block;
  }
  function replay(m){
    const detail=m.detail;
    const panel=identified(el("section","fp-panel fp-replay"),"fpReplay");
    const key=m.session.id+"-"+detail.number;
    if(replayKey!==key){
      replayKey=key;frameIndex=0;
    }
    if(requestedFrame?.session===m.session.id && requestedFrame.number===detail.number){
      frameIndex=requestedFrame.step;requestedFrame=null;
    }
    const frames=detail.frames||[];
    const nav=group("履歴の操作");
    nav.append(btn("成績・履歴に戻る",()=>{returnToOrigin=true;command("detail",null);},{id:"fpBackReview",disabled:m.busy}),
      star(detail.number,detail.starred,"fpReplayStar"));panel.append(nav);
    if(!frames.length){panel.append(note("ハンドの履歴を読み込んでいます。"));return panel;}
    const last=frames.length-1;
    frameIndex=Math.max(0,Math.min(last,frameIndex));
    const index=frameIndex,v=frames[index];
    function go(step){frameIndex=Math.max(0,Math.min(last,step));paint();}
    panel.append(table(v,false));
    const scrub=group("ハンドの再生","fp-scrub");
    scrub.append(btn("前へ",()=>go(index-1),{id:"fpReplayPrev",disabled:!index}),
      el("strong","fp-steps",index===0?"配札 0 / "+last:"手順 "+index+" / "+last),
      btn("次へ",()=>go(index+1),{id:"fpReplayNext",disabled:index===last}));
    const slider=identified(el("input"),"fpReplayRange");slider.type="range";slider.min="0";slider.max=String(last);slider.value=String(index);slider.step="1";
    slider.setAttribute("aria-label","再生する手順");slider.setAttribute("aria-valuetext","手順 "+index+" / "+last);
    slider.oninput=()=>{
      const text="手順 "+slider.value+" / "+last;
      slider.setAttribute("aria-valuetext",text);scrub.querySelector(".fp-steps").textContent=text;
    };
    slider.onchange=()=>go(Number(slider.value));scrub.append(slider);panel.append(scrub);
    const events=v.history||[];
    if(index>0){
      const previous=frames[index-1].history.length;
      const changes=events.slice(previous);
      if(changes.length) panel.append(logList(changes,v));
    }else panel.append(note("ブラインドを置き、手札を配ったところから再生します。"));
    if(v.done) panel.append(result(v));
    const decisions=detail.analysis?.decisions||[];
    const decision=decisions.find(d=>d.actionIndex===index-1);
    if(decision) panel.append(audit(decision,frames[index-1]));
    if(decisions.length){
      const select=identified(el("select"),"fpPickDecision");
      const placeholder=el("option","","自分の判断へ移動");placeholder.value="";select.append(placeholder);
      for(const d of decisions){
        const before=frames[d.actionIndex];
        const name=d.action.type==="raise" && before && before.currentBet===0?"ベット":(actions[d.action.type]||d.action.type);
        const o=el("option","",streets[d.street]+"・手順 "+num(d.actionIndex+1)+"　"+name);o.value=String(d.actionIndex+1);select.append(o);
      }
      select.value=decision?String(index):"";select.onchange=()=>{if(select.value!=="")go(Number(select.value));};
      const field=el("label","fp-select");field.append(el("span","","自分の判断"),select);panel.append(field);
    }
    return panel;
  }
  function review(m){
    const wrap=identified(el("div","fp-review"),"fpReview");
    const session=m.session;
    if(historyKey!==session.id){
      historyKey=session.id;onlyStars=false;historyOrder="recent";handCount=20;lossCount=5;replayKey=null;returnToOrigin=false;reviewOrigin=null;
    }
    if(m.detail){wrap.append(replay(m));return wrap;}
    const head=el("header","fp-panel");
    head.append(el("h2","",session.status==="ended"?"終了したセッション":"一時停止中のセッション"));
    head.append(note(dateLabel(session.startedAt)+"　完了 "+num(session.completed)+"ハンド"));
    const nav=group("セッションの操作");
    if(session.status!=="ended"){
      nav.append(btn("対局を再開",()=>command("resume"),{id:"fpResume",cls:"fp-button fp-primary",disabled:m.busy}));
      if(m.table?.done) nav.append(btn("セッション終了",()=>command("end"),{id:"fpEnd",disabled:m.busy}));
      else head.append(note("対局を再開すると、このハンドの精算後にセッションを終了できます。"));
    }
    nav.append(btn("対局一覧",()=>command("lobby"),{id:"fpLobby",disabled:m.busy}));head.append(nav);
    wrap.append(head,summaryPanel(m),historyPanel(m));return wrap;
  }
  function paint(){
    const root=document.getElementById("freePlayPanel");
    if(!root || typeof root.replaceChildren!=="function" || !latest) return;
    const focusId=root.contains(document.activeElement)?document.activeElement.id:"";
    if(focusId) restoreFocus=focusId;
    root.querySelectorAll("details[data-fp-disclosure]").forEach(d=>{
      if(d.open)remembered.add(d.dataset.fpDisclosure);else remembered.delete(d.dataset.fpDisclosure);
    });
    const fragment=document.createDocumentFragment(),m=latest;
    if(m.error){
      const err=el("div","fp-error");err.setAttribute("role","alert");
      err.append(el("span","",m.error),btn("再試行",()=>command("retry"),{id:"fpRetry",disabled:m.busy}));fragment.append(err);
    }
    if(m.loading){
      const status=note("対局を読み込んでいます。");status.setAttribute("role","status");fragment.append(status);
    }else if(m.screen==="table" && m.session) fragment.append(liveTable(m));
    else if(m.screen==="review" && m.session) fragment.append(review(m));
    else if(m.screen==="ranges" && m.ranges) fragment.append(rangesPanel(m));
    else fragment.append(lobby(m));
    root.replaceChildren(fragment);
    const page=[m.screen,m.session?.id,m.screen==="table"?m.table?.number:m.detail?.number].join("-");
    if(!m.busy && root.getClientRects().length){
      const changed=renderedPage && page!==renderedPage;
      let target=restoreFocus?document.getElementById(restoreFocus):null;
      const returning=returnToOrigin && reviewOrigin?.session===m.session?.id && m.screen==="review" && !m.detail;
      if(returning){
        target=document.getElementById(reviewOrigin.id)||document.getElementById("fpOnlyStarred");
        window.scrollTo({top:reviewOrigin.scroll});returnToOrigin=false;
      }else if(changed || (restoreFocus && (!target || !root.contains(target) || target.disabled))){
        target=root.querySelector("#fpNext, #fpHandNumber, h2, h3");
        if(target && !target.matches("button")) target.tabIndex=-1;
      }
      if(target && root.contains(target) && !target.disabled) target.focus({preventScroll:true});
      if(changed && !returning) root.scrollIntoView({block:"start"});
      renderedPage=page;restoreFocus="";
    }
  }
  function prepareDisplay(model){
    if(model.screen!=="table" || !model.frames?.length || !model.session || !model.table){
      // Leaving the table settles any running playback: coming back shows
      // the committed state, not a replay of the whole hand.
      if(animKey) animIndex=animTarget;
      if(animTimer){clearTimeout(animTimer);animTimer=null;}
      return {...model, animating:false};
    }
    const key=model.session.id+"#"+model.table.number;
    animTarget=model.frames.length-1;
    if(key!==animKey){
      animKey=key;animIndex=0;
      animStepMs=animTarget>6?Math.max(180,Math.round(3000/animTarget)):500;
    }
    if(animIndex>animTarget) animIndex=animTarget;
    const animating=animIndex<animTarget;
    if(animating && !model.busy) scheduleAnim();
    return {...model, table:model.frames[animIndex], animating};
  }
  function scheduleAnim(){
    if(animTimer) return;
    animTimer=setTimeout(()=>{
      animTimer=null;
      if(!latest || latest.screen!=="table" || !latest.frames) return;
      const target=latest.frames.length-1;
      if(animIndex>=target){ latest={...latest, animating:false}; paint(); return; }
      animIndex++;
      latest={...latest, table:latest.frames[animIndex], animating:animIndex<target};
      paint();
      if(animIndex<target) scheduleAnim();
    },animStepMs);
  }
  function skipAnim(){
    if(animTimer){clearTimeout(animTimer);animTimer=null;}
    if(!latest?.frames?.length) return;
    animIndex=latest.frames.length-1;
    latest={...latest, table:latest.frames[animIndex], animating:false};
    paint();
  }
  function render(model,controls){
    commands=controls;
    latest=prepareDisplay(model);
    paint();
    soundOnCommit(model).catch(()=>{});
  }
  return {render, tabChanged(name){if(name==="play") prepareSound("enter");else silence();}};
})();

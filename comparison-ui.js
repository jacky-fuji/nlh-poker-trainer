/* Offline decision drills. The two input files contain the solved models and
   authored ledger problems. Only reachable private-hand decisions go in the draw. */
var ComparisonPractice = (function(){
  const POT_BB = 12;
  const TIE_TOLERANCE = 1e-6; // EVs in units of the starting pot.
  const lines = {
    bbOpen: {seat:"BB",peer:"btnAfterCheck",label:"BBが先に行動",actions:["check","jam"]},
    btnAfterCheck: {seat:"BTN",peer:"bbOpen",label:"BBのチェック後にBTNが行動",actions:["check","jam"]},
    btnVsJam: {seat:"BTN",peer:"bbVsJam",label:"BTNがBBのオールインに対応",actions:["fold","call"]},
    bbVsJam: {seat:"BB",peer:"btnVsJam",label:"チェックしたBBがオールインに対応",actions:["fold","call"]}
  };
  const labels = {check:"チェック",jam:"オールイン",fold:"フォールド",call:"コール"};
  let theme = "position";
  let current = null;
  let positionQuestions = [];
  let stackQuestions = [];
  let draws;

  function indexQuestions(){
    if(draws) return;
    if(typeof POSITION_SOLUTIONS !== "undefined"){
      for(const solution of POSITION_SOLUTIONS){
        for(const model of solution.models){
          for(const [node,line] of Object.entries(lines)){
            model.policy[node].forEach((entry,handIndex)=>{
              if(entry.reach<=1e-8 || !entry.ev || !entry.ev.every(Number.isFinite)) return;
              const cards = solution.ranges[line.seat][handIndex].cards;
              positionQuestions.push({theme:"position",solution,model,entry,node,handIndex,cards,
                handKey:cards.slice().sort().join(""),heroPos:line.seat,spr:model.spr,solutionId:solution.id});
            });
          }
        }
      }
    }
    if(typeof STACK_DRILLS !== "undefined"){
      stackQuestions = STACK_DRILLS.map(drill=>({theme:"stack",drill,drillId:drill.id,heroPos:drill.spot.heroPos}));
    }
    // Open on one case where moving to the button or changing depth can
    // alter the action with the identical private hand. It remains in the cycle.
    const example = positionQuestions.find(q=>q.solutionId==="ace-high" && q.spr===1 && q.node==="bbOpen" &&
      q.cards.includes("J♦") && q.cards.includes("T♦"));
    draws = {position:makeCycleDraw(positionQuestions,example), stack:makeCycleDraw(stackQuestions)};
  }

  function focusOn(id){
    const el=$(id);
    if(el.focus) el.focus({preventScroll:true});
    el.scrollIntoView({block:"nearest"});
  }
  function selectionNote(text){
    $("compareSelectionNote").hidden=!text;
    $("compareSelectionNote").textContent=text;
  }
  function setQuestion(question,note="",moveFocus=true){
    current=question||null;
    cur=current ? Object.assign({mode:"compare"},current) : {mode:"compare",theme};
    answered=false;
    selectionNote(note);
    setText("compareVerdict","");
    setText("compareReason","");
    setText("comparePolicy","");
    render();
    if(current && moveFocus) focusOn("compareTitle");
  }
  function next(){
    indexQuestions();
    setQuestion(draws[theme]());
  }
  function atBoard(node,spr){
    return positionQuestions.filter(q=>q.solutionId===current.solutionId && q.node===node && q.spr===spr);
  }
  function otherSeat(){
    return atBoard(lines[current.node].peer,current.spr).find(q=>q.handKey===current.handKey);
  }
  function otherDepth(){
    const sameHand=positionQuestions.filter(q=>q.solutionId===current.solutionId && q.node===current.node &&
      q.handKey===current.handKey && q.spr!==current.spr);
    return sameHand.find(q=>q.spr>current.spr)||sameHand[0];
  }
  function otherStack(){
    return stackQuestions.find(q=>q.drill.pairId===current.drill.pairId && q.drillId!==current.drillId);
  }

  function setText(id,text){ $(id).textContent=text; }
  function dollars(bb){ return "$"+Number((bb*stakesBB()).toFixed(2)); }
  function amount(bb){ return Number(bb.toFixed(2))+"BB（"+dollars(bb)+"）"; }
  function cardsHTML(cards){
    return cards.map(c=>cardHTML(c[0],c[1])).join("");
  }
  function choices(){
    if(theme==="stack") return current.drill.choices;
    return lines[current.node].actions.map(id=>({id,label:labels[id]}));
  }
  function wireRelated(id,row,label){
    const button=$(id);
    button.hidden=!row;
    button.disabled=!row;
    button.textContent=label;
    button.onclick=row?()=>setQuestion(row):null;
  }

  function renderPosition(){
    const q=current, stack=POT_BB*q.spr, facing=lines[q.node].actions[0]==="fold";
    setText("compareTitle","BTN 対 BB");
    const reachable=new Set(positionQuestions.filter(row=>row.solutionId===q.solutionId && row.spr===q.spr).map(row=>row.node));
    $("compareNode").innerHTML=Object.entries(lines).map(([id,line])=>{
      const available=reachable.has(id);
      return '<option value="'+id+'"'+(available?"":" disabled")+'>'+line.label+(available?"":"（到達なし）")+'</option>';
    }).join("");
    $("compareNode").value=q.node;
    setText("compareMeta","開始ポット "+amount(POT_BB)+"　有効スタック "+amount(stack)+"　開始時SPR "+q.spr);
    $("compareBoard").innerHTML=cardsHTML(q.solution.board);
    $("compareHand").innerHTML=cardsHTML(q.cards);
    setText("compareHandLabel","あなたの手札（"+q.heroPos+"）");
    const histories={
      bbOpen:"BB（あなた）が先に行動します。",
      btnAfterCheck:"BBがチェック → BTN（あなた）の番です。",
      btnVsJam:"BBが "+amount(stack)+" をオールイン → BTN（あなた）の番です。",
      bbVsJam:"BB（あなた）がチェック → BTNが "+amount(stack)+" をオールイン → BBの番です。"
    };
    setText("compareHistory",histories[q.node]);
    const price=facing ? "現在のポットは "+amount(POT_BB+stack)+"、コール額は "+amount(stack)+"。 " : "";
    setText("compareSituation",price+"例示レンジを使い、チェックかオールイン、オールインにはフォールドかコールに絞って採点します。席を替えると、相手レンジと自分の番までの行動が変わります。両者チェックまたはコールでリバーまで配り、レーキはゼロです。");
    const ranges=["BB","BTN"].map(seat=>seat+"　"+q.solution.ranges[seat].map(h=>h.cards.join("")+" ×"+h.weight).join("、"));
    setText("compareRangesText","このフロップを練習するための開始レンジです。×の数字は組み合わせの相対的な重みです。既知カードと重なる組み合わせを除き、ここまでの行動に応じて相手の分布を更新します。\n"+
      ranges.join("\n")+"\n採点には、このレンジと2択のベットツリーで求めた均衡戦略を使います。");
    setText("compareQuestion","この2択で期待値の高いアクションは？");
    const peer=otherSeat(),depth=otherDepth();
    wireRelated("compareOtherSeat",peer,peer?"同じ手で "+peer.heroPos+" 側へ":"同じ手で席を比較");
    wireRelated("compareSameSeatDepth",depth,depth?"同じ手で SPR "+depth.spr+" へ":"同じ手で深さを比較");
    $("comparePair").hidden=true;
  }
  function renderStack(){
    const d=current.drill, s=d.spot, placed={};
    $("compareBoard").innerHTML="";
    $("compareHand").innerHTML="";
    setText("compareRangesText","");
    setText("compareTitle",d.title);
    setText("compareMeta",s.street+"　あなたは "+s.heroPos+"　開始ポット "+amount(s.startPotBB));
    const stacks=Object.entries(s.stacksBB).map(([seat,chips])=>seat+" "+amount(chips));
    const jp={check:"チェック",bet:"ベット",call:"コール",raise:"レイズ",fold:"フォールド"};
    const history=s.history.map(a=>{
      placed[a.pos]=(placed[a.pos]||0)+(a.amountBB||0);
      if(!a.amountBB) return a.pos+" "+jp[a.action];
      return a.pos+" "+jp[a.action]+"で追加 "+a.amountBB+"BB"+
        (placed[a.pos]!==a.amountBB?"（このストリート計 "+placed[a.pos]+"BB）":"")+(a.allIn?"・オールイン":"");
    });
    setText("compareHistory","開始時の残りスタック　"+stacks.join(" ／ ")+"\n"+
      (history.length?"行動順　"+history.join(" → "):"このストリートの最初のアクションです。"));
    setText("compareSituation",d.situation);
    setText("compareQuestion",d.question);
    $("compareOtherSeat").hidden=true;
    $("compareSameSeatDepth").hidden=true;
    const pair=otherStack();
    wireRelated("comparePair",pair,pair?pair.drill.changedSeat+" の開始スタックを "+pair.drill.depthBB+"BB に変更":"対の問題へ");
  }
  function render(){
    if(!cur || cur.mode!=="compare") return;
    segSet("compareThemes","data-theme",theme);
    $("compareStatus").hidden=!!current;
    $("compareContent").hidden=!current;
    if(!current){
      const other=theme==="position" && stackQuestions.length?"スタック・ポット":
        theme==="stack" && positionQuestions.length?"BTN 対 BB":"RFI・フロップ";
      setText("compareStatus","このテーマの問題を読み込めませんでした。"+other+"の練習は続けられます。接続後に再読み込みしてください。");
      return;
    }
    const position=theme==="position";
    $("compareNodeControl").hidden=!position;
    $("compareDeal").hidden=!position;
    $("compareRanges").hidden=!position;
    if(position) renderPosition(); else renderStack();
    const actions=$("compareActions");
    actions.innerHTML="";
    for(const c of choices()){
      const b=document.createElement("button");
      b.setAttribute("data-choice",c.id); b.textContent=c.label;
      b.disabled=answered;
      if(position) b.className={fold:"a-fold",call:"a-call",jam:"a-allin",check:""}[c.id];
      const displayed=cur;
      b.onclick=()=>{if(cur===displayed) answerChoice(c.id);};
      actions.appendChild(b);
    }
    $("compareFeedback").hidden=!answered;
    hints();
    if(answered) feedback();
  }

  function score(id){
    if(theme==="stack") return id===current.drill.correctId;
    const index=lines[current.node].actions.indexOf(id), ev=current.entry.ev;
    return Math.max(...ev)-ev[index]<=TIE_TOLERANCE;
  }
  function answerChoice(id){
    if(answered || !current || !choices().some(c=>c.id===id)) return;
    cur.picked=id;
    answered=true;
    recordResult(score(id),theme==="position"?"比較 "+current.heroPos:"スタック");
    render();
    focusOn("compareFeedback");
  }
  function percent(value){ return Number((value*100).toFixed(2))+"%"; }
  function bbEv(value){
    const bb=value*POT_BB;
    const digits=Math.abs(bb)>0 && Math.abs(bb)<0.01?5:2;
    return (bb>0?"+":"")+Number(bb.toFixed(digits))+"BB";
  }
  function feedback(){
    const ok=score(cur.picked);
    $("compareVerdict").className="verdict "+(ok?"good":"bad");
    setText("compareVerdict",ok?"◎ 正解":"× ミス");
    if(theme==="stack"){
      const d=current.drill;
      const selected=d.choices.find(c=>c.id===cur.picked), correct=d.choices.find(c=>c.id===d.correctId);
      setText("compareReason","選んだ答えは "+selected.label+"、この条件での答えは "+correct.label+" です。");
      setText("comparePolicy",d.explanation);
      return;
    }
    const actions=lines[current.node].actions, e=current.entry, best=Math.max(...e.ev);
    const alternatives=actions.filter((a,i)=>best-e.ev[i]<=TIE_TOLERANCE);
    const reason=alternatives.length===2?"期待値の差が計算の許容幅内なので、どちらを選んでも正解です。":
      "この条件では"+labels[alternatives[0]]+"の期待値が高くなります。";
    const reasoning={
      bbOpen:"BBのチェックの期待値には、BTNがチェックで返す場合とオールインする場合が含まれます。",
      btnAfterCheck:"BTNがチェックで返せば、追加投資なしでリバーへ進めます。オールインの期待値にはBBが降りる場合も含まれます。",
      btnVsJam:"BBが先にオールインした頻度で相手レンジを絞り、コールの追加額と最終ポットから得る取り分を比べます。",
      bbVsJam:"BBのチェック後にBTNがオールインする頻度で相手レンジを絞り、コールの追加額と最終ポットから得る取り分を比べます。"
    };
    setText("compareReason","あなたは"+labels[cur.picked]+"を選びました。"+reason+reasoning[current.node]);
    setText("comparePolicy","この手札・行動履歴でのモデルの頻度は、"+labels[actions[0]]+" "+percent(1-e.p)+"、"+
      labels[actions[1]]+" "+percent(e.p)+" です。");
  }
  function hints(){
    if(!current) return;
    const position=theme==="position";
    setText("hintEvLabel",position?"EV（期待値）":"コールEV");
    let metric=null, detail="", note="";
    if(position){
      const q=current, facing=lines[q.node].actions[0]==="fold";
      const stack=POT_BB*q.spr, pot=POT_BB+stack;
      metric={equity:q.entry.eq,call:facing?stack*stakesBB():0,pot:pot*stakesBB(),
        finalPot:(pot+stack)*stakesBB(),required:stack/(pot+stack),
        ev:facing?q.entry.ev[1]*POT_BB*stakesBB():null};
      detail="あなたの手札とここまでの行動で絞った相手レンジに対する、リバーでの平均の取り分です。引き分けは折半します。";
      if(!facing) note="ここではチェックとオールインから選びます。ポットオッズとコールEVは、オールインに直面する場面で確認できます。";
    }else{
      note="スタック問題で使う前提と取り分は問題文にあります。回答後に各ポットの計算を確認できます。";
    }
    const visible=paintMathHints(answered?"compareFeedbackHints":"compareQuestionHints",metric,detail);
    if(position && !answered && !visible.odds && !visible.equity && !visible.ev && !note && Object.values(hintTiming).includes("after")){
      note="回答後に計算結果を表示します。";
    }
    $("hintContext").hidden=!note;
    setText("hintContext",note);
    const facing=position && lines[current.node].actions[0]==="fold";
    const showEV=position && hintVisible("ev") && (!facing || answered);
    $("compareActionEv").hidden=!showEV;
    let text="";
    if(showEV){
      const a=lines[current.node].actions,e=current.entry.ev;
      if(!facing) text="この判断からのEV　"+a.map((id,i)=>labels[id]+" "+bbEv(e[i])).join(" ／ ")+"。";
      if(answered){
        const loss=Math.max(...e)-e[a.indexOf(cur.picked)];
        text+="最も高い選択との差は "+bbEv(loss).replace(/^\+/,"")+" です。";
      }
    }
    setText("compareActionEv",text);
  }
  function wire(){
    segWire("compareThemes","data-theme",selected=>{
      if(selected===theme && current) return;
      theme=selected; next();
    });
    $("compareNext").onclick=next;
    $("compareRepeat").onclick=()=>{if(current) setQuestion(current);};
    $("compareNode").onchange=function(){
      if(theme!=="position" || !current) return;
      const candidates=atBoard(this.value,current.spr);
      const candidate=candidates.find(q=>q.handKey===current.handKey)||candidates[0];
      if(!candidate){
        this.value=current.node;
        selectionNote("この深さでは、指定した行動場面に到達する手札がありません。");
        return;
      }
      const note=candidate.handKey===current.handKey?"":"元の手札はこの場面に到達しないため、同じボードとSPRで別の手札を表示しています。";
      setQuestion(candidate,note,false);
    };
  }
  return {next,render,hints,wire};
})();

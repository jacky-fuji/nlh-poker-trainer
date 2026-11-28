/* Local, read-only views of scored decisions. Review queues retain the recorded seat. */
var PracticeAnalysisUI = (function(){
  "use strict";
  const minSample = 20, minGridHands = 30;
  const categories = [
    {key:"outside", label:"レンジ外レイズ", denominator:"never", opportunity:"レイズ頻度0%の機会"},
    {key:"missed", label:"レイズの見送り", denominator:"always", opportunity:"レイズ頻度100%の機会"},
    {key:"other", label:"その他のミス", denominator:"total", opportunity:"全回答"}
  ];
  const preferenceKey = "nlh-poker-trainer.analysis-view.v1";
  const numberFormat = new Intl.NumberFormat("ja-JP", {maximumFractionDigits:2});
  const expanded = new Set(), selectedHands = new Map();
  let formatChoice = null, dealChoice = null, readPreferences = false;

  function readView(){
    if(readPreferences) return;
    readPreferences = true;
    try{
      const saved = JSON.parse(sessionStorage.getItem(preferenceKey));
      if(!saved) return;
      if(["6max","9max"].includes(saved.format)) formatChoice = saved.format;
      if(["random","cycle"].includes(saved.deal)) dealChoice = saved.deal;
      if(Array.isArray(saved.expanded)) saved.expanded.forEach(key=>expanded.add(key));
    }catch{ /* Preferences remain usable in memory when browser storage is unavailable. */ }
  }
  function saveView(){
    try{
      sessionStorage.setItem(preferenceKey, JSON.stringify({format:formatChoice, deal:dealChoice, expanded:[...expanded]}));
    }catch{}
  }
  function rememberOpen(details){
    const key = details.dataset.disclosure;
    if(details.open === expanded.has(key)) return;
    if(details.open) expanded.add(key); else expanded.delete(key);
    saveView();
  }
  function element(tag, className, text){
    const e = document.createElement(tag);
    if(className) e.className = className;
    if(text !== undefined) e.textContent = text;
    return e;
  }
  function number(n){ return numberFormat.format(n); }
  function rate(n, base){ return number(Math.round(1000*n/base)/10)+"%"; }
  function bb(value){ return value>0 && value<0.01 ? "0.01 BB未満" : number(value)+" BB"; }
  function hint(text){ return element("p", "analysis-note", text); }
  function labelWithSelect(id, title, options, current, change){
    const label = element("label", "analysis-field");
    const select = element("select");
    select.id = id;
    for(const [value, text] of options){
      const option = element("option", "", text);
      option.value = value; select.append(option);
    }
    select.value = current;
    select.onchange = ()=>change(select.value);
    label.append(element("span", "", title), select);
    return label;
  }
  function disclosure(key, id, summary, build){
    const details = element("details");
    details.dataset.disclosure = key;
    if(id) details.id = id;
    details.open = expanded.has(key);
    details.append(summary);
    let built = false;
    function fill(){
      if(!built){ built = true; details.append(build()); }
    }
    if(details.open) fill();
    summary.addEventListener("click", fill, {once:true});
    details.addEventListener("toggle", ()=>{
      if(!details.isConnected) return;
      if(details.open) fill();
      rememberOpen(details);
    });
    return details;
  }
  function legend(withGrid){
    const list = element("ul", "analysis-legend");
    const colors = [...categories.map(c=>[c.key,c.label]), ["correct", "正解"]];
    if(withGrid) colors.push(["multiple","複数種のミス"],["unseen","未回答"]);
    for(const [key,label] of colors){
      const li = element("li"), swatch = element("i", "analysis-color-"+key);
      swatch.setAttribute("aria-hidden", "true");
      li.append(swatch, label); list.append(li);
    }
    return list;
  }
  function mixedSummary(mixed){
    const block = element("div", "analysis-mixed");
    block.append(element("h4", "", "混合ハンドのレイズ頻度"));
    if(!mixed.total){
      block.append(hint("どちらの選択も許容されるハンドの記録はまだありません。"));
      return block;
    }
    const actual = number(mixed.raises)+"回"+(mixed.total>=minSample?"（"+rate(mixed.raises,mixed.total)+"）":"");
    const expected = mixed.expected>0 && mixed.expected<0.01?"0.01回未満":number(mixed.expected)+"回";
    block.append(element("p", "", number(mixed.total)+"回答中、実際のレイズは "+actual+
      "。回答時の指定頻度を合計した期待回数は "+expected+
      (mixed.total>=minSample?"（平均 "+rate(mixed.expected,mixed.total)+"）":"")+"です。"));
    if(mixed.total < minSample){
      block.append(hint("20回答未満のため、頻度の偏りはまだ判断できません。"));
    }else{
      // Hoeffding controls the two tails for independent, non-identical Bernoulli draws.
      const margin = Math.sqrt(mixed.total*Math.log(40)/2);
      const low = Math.max(0,Math.ceil(mixed.expected-margin));
      const high = Math.min(mixed.total,Math.floor(mixed.expected+margin));
      block.append(hint("各問で指定頻度どおりに独立に選ぶと仮定した、レイズ回数の保守的な95%参考範囲は "+
        number(low)+"～"+number(high)+"回です。頻度とのずれは個別のミスに数えません。"));
    }
    return block;
  }
  function handDescription(row){
    return row.hk+"　全"+number(row.total)+"問・ミス"+number(row.wrong)+"回（"+
      categories.map(c=>c.label+" "+number(row[c.key])).join("、")+"）";
  }
  function handOverlay(ctx, pos, hands){
    const key = ctx.key+"-"+pos+"-hands";
    const summary = element("summary", "", "ハンド別の記録　"+number(hands.length)+" / 169種類");
    summary.id = "analysisGridToggle-"+pos;
    const details = disclosure(key, "", summary, ()=>{
      const wrap = element("div", "analysis-map-body");
      wrap.append(hint("マスの数字はミス回数です。ハンドを選ぶと回答数と内訳を確認できます。"));
      const lookup = new Map(hands.map(row=>[row.hk,row]));
      const grid = element("div", "analysis-hand-map");
      grid.dataset.analysisGrid = pos;
      // The dropdown below provides the same information to touch and screen-reader users.
      grid.setAttribute("aria-hidden", "true");
      for(const hk of ALL_HANDS){
        const row = lookup.get(hk);
        const kinds = row ? categories.filter(c=>row[c.key]) : [];
        const color = row ? (kinds.length>1?"multiple":kinds.length?kinds[0].key:"correct") : "unseen";
        const cell = element("div", "analysis-cell analysis-color-"+color);
        cell.title = row ? handDescription(row) : hk+"　未回答";
        cell.append(element("span", "", hk));
        if(row) cell.append(element("b", "", row.wrong>99?"99+":String(row.wrong)));
        grid.append(cell);
      }
      const answer = element("p", "analysis-hand-result");
      answer.setAttribute("aria-live","polite");
      const previous = selectedHands.get(key);
      const first = ALL_HANDS.includes(previous)?previous:(hands.find(row=>row.wrong)||hands[0]).hk;
      const describe = hk=>lookup.has(hk)?handDescription(lookup.get(hk)):hk+" は未回答です。";
      const options = ALL_HANDS.map(hk=>[hk, hk+"（"+(lookup.has(hk)?number(lookup.get(hk).total)+"問":"未回答")+"）"]);
      const select = labelWithSelect("analysisHand-"+pos, "ハンドの内訳", options, first, hk=>{
        selectedHands.set(key,hk); answer.textContent = describe(hk);
      });
      answer.textContent = describe(first);
      wrap.append(grid, legend(true), select, answer);
      return wrap;
    });
    details.className = "analysis-map";
    return details;
  }
  function reviewButton(ctx, pos, category, title, items){
    const b = element("button", "analysis-review", title+"を復習（"+number(items.length)+"ハンド）");
    b.type = "button";
    b.dataset.analysisReview = category; b.dataset.position = pos;
    b.id = "analysisReview-"+pos+"-"+category;
    b.setAttribute("aria-label",pos+"の"+(category==="all"?b.textContent.replace("この席の",""):b.textContent));
    b.onclick = ()=>ctx.onReview(items);
    return b;
  }
  function seatBody(ctx, row){
    const wrap = element("div", "analysis-seat-body");
    if(!row.total){
      wrap.append(hint("この席の回答はまだありません。"));
      return wrap;
    }
    const hands = PracticeAnalysis.rfiHands(ctx.analysis,ctx.format,ctx.deal,row.pos);
    const dl = element("dl", "analysis-categories");
    for(const {key,label,denominator,opportunity} of categories){
      const term = element("dt","",label);
      const dd = element("dd"), count = row[key], base = row[denominator];
      const line = element("p");
      line.append(element("strong", "num", number(count)+" / "+number(base)), "　"+opportunity);
      if(base>=minSample) line.append("（"+rate(count,base)+"）");
      else if(base>0) line.append(element("small","analysis-sample","20機会未満"));
      dd.append(line);
      if(key==="other") dd.append(hint("このRFIチャートで選べないコールやオールインを含みます。"));
      if(count){
        const examples = hands.filter(h=>h[key]).sort((a,b)=>b[key]-a[key]).slice(0,3);
        dd.append(hint("例　"+examples.map(h=>h.hk+" "+number(h[key])+"回").join("、")));
        const items = PracticeAnalysis.reviewItems(ctx.analysis,ctx.format,ctx.deal,row.pos,key);
        if(items.length && ctx.onReview) dd.append(reviewButton(ctx,row.pos,key,label,items));
      }
      dl.append(term,dd);
    }
    wrap.append(dl, mixedSummary(row.mixed));
    if(row.wrong && ctx.onReview){
      const items = PracticeAnalysis.reviewItems(ctx.analysis,ctx.format,ctx.deal,row.pos,"all");
      if(items.length) wrap.append(reviewButton(ctx,row.pos,"all","この席のミス",items));
      if(hands.filter(h=>h.wrong).length>items.length) wrap.append(hint("復習の対象が30ハンドを超えるときは、ミスの多い順に30ハンドを出題します。"));
    }
    if(hands.length>=minGridHands) wrap.append(handOverlay(ctx,row.pos,hands));
    else wrap.append(hint("記録済み "+number(hands.length)+" / 169種類。30種類に達するとハンド表を表示します。"));
    return wrap;
  }
  function seatRow(ctx, row){
    const summary = element("summary", "analysis-seat-summary");
    summary.id = "analysisSeat-"+row.pos;
    const seat = element("b","analysis-seat-name",row.pos);
    const chart = element("span", "analysis-bar");
    chart.dataset.analysisChart = row.pos;
    chart.setAttribute("aria-hidden","true");
    const counts = [...categories.map(c=>[c.key,row[c.key]]), ["correct",row.total-row.wrong]];
    if(row.total){
      for(const [key,n] of counts){
        if(!n) continue;
        const segment = element("i", "analysis-color-"+key);
        segment.style.width = (100*n/row.total)+"%";
        chart.append(segment);
      }
    }
    const count = element("span", "analysis-seat-count num", number(row.wrong)+" / "+number(row.total));
    count.setAttribute("aria-label",number(row.total)+"問中"+number(row.wrong)+"回のミス");
    const desc = element("small", "analysis-composition", row.total ?
      "範囲外 "+number(row.outside)+" ・ 見送り "+number(row.missed)+" ・ その他 "+number(row.other)+" ・ 正解 "+number(row.total-row.wrong) : "未回答");
    summary.append(seat,chart,count,desc);
    const details = disclosure(ctx.key+"-"+row.pos, "", summary, ()=>seatBody(ctx,row));
    details.className = "analysis-seat";
    details.dataset.analysisPosition = row.pos;
    return details;
  }
  function flopPanel(ctx){
    const f = PracticeAnalysis.flopSummary(ctx.analysis, ctx.format);
    const summary = element("summary","analysis-flop-summary");
    summary.id = "analysisFlopToggle";
    const total = element("span","analysis-flop-total num",number(f.total)+"問");
    total.id = "analysisFlopTotal";
    summary.append(element("strong","","フロップのコール判断"),total);
    const details = disclosure("flop","analysisFlop",summary,()=>{
      const wrap = element("div","analysis-flop-body");
      wrap.append(hint("相手の手札が固定され、コール後はチェックでリバーまで進む問題が対象です。レーキは0。フォールドのEVを0 BBとして、より高い選択と実際の回答とのEV差を集計します。"));
      if(!f.total){
        wrap.append(element("p","","この形式のコール／フォールドの回答はまだありません。"));
        return wrap;
      }
      const line = element("p","analysis-flop-line");
      line.append(element("strong","num","ミス "+number(f.wrong)+" / "+number(f.total)+"問"),
        element("strong","num","EV差の合計 "+bb(f.lossBB)));
      wrap.append(line);
      for(const [label,count,loss] of [["マイナスEVでコール",f.overcalls,f.overcallLossBB],
        ["プラスEVでフォールド",f.missedCalls,f.missedCallLossBB]]){
        const row = element("div","analysis-flop-row");
        row.append(element("span","",label), element("b","num",number(count)+"回 ・ "+bb(loss)));
        wrap.append(row);
      }
      if(f.total<minSample) wrap.append(hint("20回答未満のため、記録した件数とEV差を表示しています。"));
      return wrap;
    });
    details.className = "analysis-flop";
    return details;
  }
  function render(analysis, options){
    const root = document.getElementById("practiceAnalysis");
    if(!root || typeof root.replaceChildren!=="function" || typeof PracticeAnalysis==="undefined") return;
    readView();
    root.querySelectorAll("details[data-disclosure]").forEach(rememberOpen);
    const focusId = root.contains(document.activeElement)?document.activeElement.id:"";
    const format = formatChoice || (options.format==="9max"?"9max":"6max");
    const deal = dealChoice || (options.deal==="cycle"?"cycle":"random");
    const ctx = {analysis,format,deal,onReview:options.onReview,key:format+"-"+deal};
    const summary = PracticeAnalysis.rfiSummary(analysis,format,deal);
    const section = element("section", "analysis-rfi");
    const heading = element("h3","","RFIの判断分析");
    heading.id = "analysisRfiTitle"; section.setAttribute("aria-labelledby",heading.id);
    const controls = element("div","analysis-controls");
    controls.append(labelWithSelect("analysisFormat","テーブル形式",[["6max","6-max"],["9max","9-max"]],format,value=>{
      formatChoice=value; saveView(); render(analysis,options);
    }), labelWithSelect("analysisDeal","RFIの配り方",[["random","通常の配札"],["cycle","全ハンドを一巡"]],deal,value=>{
      dealChoice=value; saveView(); render(analysis,options);
    }));
    section.append(heading, controls);
    const headline = element("p", "analysis-headline");
    const total = element("strong","num",number(summary.total)); total.id = "analysisRfiTotal";
    const wrong = element("strong","num",number(summary.wrong)); wrong.id = "analysisRfiWrong";
    headline.append("RFI ", total,"問　ミス ", wrong,"回");
    if(summary.total>=minSample) headline.append("（"+rate(summary.wrong,summary.total)+"）");
    section.append(headline);
    if(summary.total){
      if(summary.total>=minSample && summary.wrong){
        const most = Math.max(...categories.map(c=>summary[c.key]));
        const names = categories.filter(c=>summary[c.key]===most).map(c=>c.label);
        const result = element("p","analysis-leading","最も多いミスは"+names.join("・")+"（"+(names.length>1?"各":"")+number(most)+"回）です。");
        result.id = "analysisLeading"; section.append(result);
      }else if(summary.total<minSample){
        section.append(hint("20回答未満のため、傾向は判断せず、記録した回数を表示します。"));
      }
      section.append(hint("棒は各席の全回答に占める内訳、右はミス数／回答数です。内訳は回答時のレンジで集計し、席を開いて始める復習は現在のレンジで採点します。"), legend(false));
      const seats = element("div","analysis-seats");
      for(const row of summary.positions) seats.append(seatRow(ctx,row));
      const mixedToggle = element("summary","","全席の混合ハンド");
      mixedToggle.id = "analysisMixedToggle";
      const mixed = disclosure("mixed-"+ctx.key, "analysisMixed", mixedToggle,()=>mixedSummary(summary.mixed));
      mixed.className = "analysis-mixed-details";
      section.append(seats,mixed);
    }else section.append(hint("この条件のRFI回答はまだありません。分析を追加してから練習したハンドが、ここに記録されます。"));
    const review = PracticeAnalysis.rfiSummary(analysis,format,"review");
    if(review.total){
      const separate = hint("復習は別集計　"+number(review.total)+"問中 "+number(review.total-review.wrong)+"問正解（このテーブル形式の累計）。");
      separate.id = "analysisReviewSummary"; section.append(separate);
    }
    root.replaceChildren(section,flopPanel(ctx));
    if(focusId){
      const focusTarget = document.getElementById(focusId);
      if(focusTarget && root.contains(focusTarget)) focusTarget.focus({preventScroll:true});
    }
  }
  return {render};
})();

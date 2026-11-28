"use strict";

// Save sufficient statistics by observed hand, so customized chart frequencies
// and past EVs never have to be inferred from the current configuration.
var PracticeAnalysis = (function () {
  const seats = {
    "6max": ["UTG", "MP", "CO", "BTN", "SB"],
    "9max": ["UTG", "UTG+1", "MP", "MP+1", "HJ", "CO", "BTN", "SB"]
  };
  const deals = ["random", "cycle", "review"];
  const actions = ["raise", "fold", "nonraise", "call", "allin"];
  const categories = ["outside", "missed", "other"];
  const ranks = "AKQJT98765432";
  const hands = [];
  for (const row of ranks) {
    for (const col of ranks) {
      if (row === col) hands.push(row + col);
      else if (ranks.indexOf(row) < ranks.indexOf(col)) hands.push(row + col + "s");
      else hands.push(col + row + "o");
    }
  }
  const handSet = new Set(hands);
  const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const isCount = value => Number.isSafeInteger(value) && value >= 0;
  const isFormat = format => typeof format === "string" && Object.hasOwn(seats, format);
  const groupKey = (format, deal, pos) => [format, deal, pos].join("|");
  const wrong = row => row.outside + row.missed + row.other;

  function empty() {
    return {rfi: {}, flop: {}};
  }

  function emptyRfi() {
    return {total: 0, outside: 0, missed: 0, other: 0, never: 0, always: 0,
      mixed: {total: 0, raises: 0, expected: 0}};
  }

  function emptyFlop() {
    return {total: 0, overcalls: 0, missedCalls: 0, overcallLossBB: 0, missedCallLossBB: 0};
  }

  function addRfi(target, row) {
    target.total += row.total;
    target.outside += row.outside;
    target.missed += row.missed;
    target.other += row.other;
    target.never += row.never;
    target.always += row.always;
    target.mixed.total += row.mixed.total;
    target.mixed.raises += row.mixed.raises;
    target.mixed.expected += row.mixed.expected;
    return target;
  }

  function validRfiRow(row) {
    if (!isObject(row) || !isObject(row.mixed)) return false;
    const {total, outside, missed, other, never, always, mixed} = row;
    if (![total, outside, missed, other, never, always, mixed.total, mixed.raises].every(isCount) || total === 0) {
      return false;
    }
    // At a mixed frequency only unsupported actions are absent from mixed.total.
    const mixedUnsupported = total - never - always - mixed.total;
    return outside <= never && missed <= always && mixedUnsupported >= 0 && mixedUnsupported <= other &&
      wrong(row) <= total - mixed.total && mixed.raises <= mixed.total &&
      Number.isFinite(mixed.expected) &&
      (mixed.total === 0 ? mixed.expected === 0 : mixed.expected > 0 && mixed.expected < mixed.total);
  }

  function validLoss(amount, errors) {
    return Number.isFinite(amount) && (errors === 0 ? amount === 0 : amount > 0);
  }

  function validFlopRow(row) {
    if (!isObject(row)) return false;
    const {total, overcalls, missedCalls, overcallLossBB, missedCallLossBB} = row;
    return [total, overcalls, missedCalls].every(isCount) && total > 0 && overcalls <= total - missedCalls &&
      validLoss(overcallLossBB, overcalls) && validLoss(missedCallLossBB, missedCalls) &&
      Number.isFinite(overcallLossBB + missedCallLossBB);
  }

  function restore(raw, maxTotal = Number.MAX_SAFE_INTEGER) {
    const result = empty();
    if (!isObject(raw) || !isCount(maxTotal)) return result;
    const rfi = Object.hasOwn(raw, "rfi") && isObject(raw.rfi) ? raw.rfi : null;
    const flop = Object.hasOwn(raw, "flop") && isObject(raw.flop) ? raw.flop : null;
    let remaining = maxTotal;
    for (const [format, positions] of Object.entries(seats)) {
      if (rfi) {
        for (const deal of deals) {
          for (const pos of positions) {
            const key = groupKey(format, deal, pos);
            const group = Object.hasOwn(rfi, key) && rfi[key];
            if (!isObject(group)) continue;
            // Only these 169 hands can create records, even in a malformed save.
            for (const hk of hands) {
              if (!Object.hasOwn(group, hk)) continue;
              const row = group[hk];
              if (!validRfiRow(row) || row.total > maxTotal) continue;
              // If individually plausible records jointly exceed the lifetime
              // score, there is no way to tell which observed counts are real.
              if (row.total > remaining) return empty();
              remaining -= row.total;
              (result.rfi[key] ??= {})[hk] = addRfi(emptyRfi(), row);
            }
          }
        }
      }
      const row = flop && Object.hasOwn(flop, format) && flop[format];
      if (validFlopRow(row) && row.total <= maxTotal) {
        const {total, overcalls, missedCalls, overcallLossBB, missedCallLossBB} = row;
        if (total > remaining) return empty();
        remaining -= total;
        result.flop[format] = {total, overcalls, missedCalls, overcallLossBB, missedCallLossBB};
      }
    }
    return result;
  }

  function record(analysis, entry) {
    if (!isObject(analysis?.rfi) || !isObject(analysis.flop) || !isObject(entry) || !isFormat(entry.format)) {
      return false;
    }
    const {kind, format, action} = entry;
    if (kind === "flop") {
      const {callEV} = entry;
      if ((action !== "call" && action !== "fold") || !Number.isFinite(callEV)) return false;
      const row = analysis.flop[format] ??= emptyFlop();
      const overcall = action === "call" && callEV < 0;
      const missedCall = action === "fold" && callEV > 0;
      const loss = overcall || missedCall ? Math.abs(callEV) : 0;
      if (row.total === Number.MAX_SAFE_INTEGER || !Number.isFinite(row.overcallLossBB + row.missedCallLossBB + loss)) {
        return false;
      }
      row.total++;
      if (overcall) {
        row.overcalls++;
        row.overcallLossBB += loss;
      } else if (missedCall) {
        row.missedCalls++;
        row.missedCallLossBB += loss;
      }
      return true;
    }
    const {deal, pos, hk, raiseFreq} = entry;
    if (kind !== "rfi" || !deals.includes(deal) || !seats[format].includes(pos) || !handSet.has(hk) ||
        !actions.includes(action) || !Number.isFinite(raiseFreq) || raiseFreq < 0 || raiseFreq > 1) return false;
    const group = analysis.rfi[groupKey(format, deal, pos)] ??= {};
    const row = group[hk] ??= emptyRfi();
    if (row.total === Number.MAX_SAFE_INTEGER) return false;
    row.total++;
    if (raiseFreq === 0) row.never++;
    if (raiseFreq === 1) row.always++;
    if (action === "call" || action === "allin") row.other++;
    else if (raiseFreq === 0 && action === "raise") row.outside++;
    else if (raiseFreq === 1 && action !== "raise") row.missed++;
    else if (raiseFreq > 0 && raiseFreq < 1) {
      row.mixed.total++;
      if (action === "raise") row.mixed.raises++;
      row.mixed.expected += raiseFreq;
    }
    return true;
  }

  function rfiSummary(analysis, format, deal) {
    const total = emptyRfi();
    const positions = [];
    if (isFormat(format) && deals.includes(deal)) {
      for (const pos of seats[format]) {
        const group = analysis?.rfi?.[groupKey(format, deal, pos)];
        const counts = Object.values(group || {}).reduce(addRfi, emptyRfi());
        addRfi(total, counts);
        positions.push({pos, ...counts, wrong: wrong(counts)});
      }
    }
    return {...total, wrong: wrong(total), positions};
  }

  function selectedSeats(format, deal, pos) {
    if (!isFormat(format) || !deals.includes(deal)) return [];
    if (pos == null || pos === "all") return seats[format];
    return seats[format].includes(pos) ? [pos] : [];
  }

  function rfiHands(analysis, format, deal, pos) {
    const groups = selectedSeats(format, deal, pos).map(seat => analysis?.rfi?.[groupKey(format, deal, seat)]);
    const observed = [];
    for (const hk of hands) {
      const counts = {hk, total: 0, outside: 0, missed: 0, other: 0};
      for (const group of groups) {
        const row = group?.[hk];
        if (!row) continue;
        counts.total += row.total;
        for (const category of categories) counts[category] += row[category];
      }
      if (counts.total) observed.push({...counts, wrong: wrong(counts)});
    }
    return observed;
  }

  function reviewItems(analysis, format, deal, pos, category = "wrong") {
    if (category === "all") category = "wrong";
    if (category !== "wrong" && !categories.includes(category)) return [];
    const selected = [];
    for (const seat of selectedSeats(format, deal, pos)) {
      for (const row of rfiHands(analysis, format, deal, seat)) {
        if (row[category]) selected.push({format, pos: seat, hk: row.hk, count: row[category]});
      }
    }
    // Stable sort preserves seat and 13×13 chart order for equally frequent errors.
    return selected.sort((a, b) => b.count - a.count).slice(0, 30).map(({format, pos, hk}) => ({format, pos, hk}));
  }

  function flopSummary(analysis, format) {
    const row = (isFormat(format) && analysis?.flop?.[format]) || emptyFlop();
    return {...row, wrong: row.overcalls + row.missedCalls, lossBB: row.overcallLossBB + row.missedCallLossBB};
  }

  return {empty, restore, record, rfiSummary, rfiHands, reviewItems, flopSummary};
})();

if (typeof module !== "undefined" && module.exports) module.exports = PracticeAnalysis;

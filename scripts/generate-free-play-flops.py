"""Solve a fixed BTN c-bet game against a BB caller on canonical flops.

Requires NumPy and SciPy (HiGHS). Only the generated JS ships to the device.
Re-run with --check to verify the checked-in policies and their certificates.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor
from importlib.util import module_from_spec, spec_from_file_location
from itertools import combinations
import json
import os
from pathlib import Path
import re

# Each process solves one board; keep the BLAS workers from contending.
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"
import numpy as np
from scipy.optimize import linprog
from scipy.sparse import csr_matrix, eye, hstack

ROOT = Path(__file__).resolve().parents[1]
spec = spec_from_file_location("drill_solver", ROOT / "scripts/generate-position-solutions.py")
drill = module_from_spec(spec)
spec.loader.exec_module(drill)
POT, BET = 5.5, 2.
# Suits are canonicalised in descending rank order. The lookup also handles
# all permutations of the three physical cards and their suits.
RANK_TRIPLES = ("A72", "K94", "Q83", "J74", "T62", "987",
                "AK5", "QJ4", "T95", "876", "654", "K83")
SUIT_PATTERNS = ("♠♥♦", "♠♥♠", "♠♠♥", "♠♥♥", "♠♠♠")
BOARDS = tuple("".join(rank+suit for rank,suit in zip(ranks,pattern))
               for ranks in RANK_TRIPLES for pattern in SUIT_PATTERNS)
# Illustrative cold-calling prior, defined before the flop, uniform within each class.
BB_CLASSES = set("22 33 44 55 66 77 88 99 TT JJ A2s A3s A4s A5s A6s A7s A8s A9s ATs AJs AQs K5s K6s K7s K8s K9s KTs KJs KQs Q7s Q8s Q9s QTs QJs J7s J8s J9s JTs T7s T8s T9s 97s 98s 86s 87s 75s 76s 64s 65s 54s A8o A9o ATo AJo AQo KTo KJo KQo QTo QJo JTo T9o 98o".split())


def source_weights():
    html = (ROOT / "index.html").read_text()
    src = html.split("var SRC_6MAX={", 1)[1].split("};", 1)[0]
    cells = re.search(r'"BTN":"([^"]+)"', src).group(1)
    return {parts[0]: float(parts[1]) if len(parts) == 2 else 1.
            for cell in cells.split(",") if (parts := cell.strip().split(":"))}


def hand_class(a, b):
    low, high = drill.FACES[a // 4], drill.FACES[b // 4]
    return high + low + ("" if high == low else "s" if a % 4 == b % 4 else "o")


def showdown_equities(board, bb, btn):
    # Score each private combo once per turn/river. Use -1 for a blocker.
    available = sorted(set(range(52)) - set(board))
    runs = list(combinations(available, 2))
    scores = {}
    for pair in set(bb + btn):
        base = board + pair
        scores[pair] = [(-1 if a in pair or b in pair else drill.score_seven(base + (a, b))) for a, b in runs]
    btn_ranks = np.array([scores[pair] for pair in btn], dtype=np.int32)
    eq = np.zeros((len(bb), len(btn)))
    valid = np.zeros(eq.shape, dtype=bool)
    for i, pair in enumerate(bb):
        rank = np.array(scores[pair], dtype=np.int32)
        legal = (rank >= 0) & (btn_ranks >= 0)
        valid[i] = [a not in pair and b not in pair for a,b in btn]
        # 45 choose 2 possible runouts with four private cards dealt.
        assert np.all(legal.sum(axis=1)[valid[i]] == 990)
        wins = np.sum(legal & (btn_ranks > rank), axis=1)
        ties = np.sum(legal & (btn_ranks == rank), axis=1)
        eq[i] = (wins + ties / 2) / 990
    return eq, valid


def solve(board_text):
    board = tuple(drill.CARD_ID[board_text[i:i+2]] for i in (0,2,4))
    combos = list(combinations(sorted(set(range(52)) - set(board)),2))
    freq = source_weights()
    bb = [pair for pair in combos if hand_class(*pair) in BB_CLASSES]
    btn = [pair for pair in combos if hand_class(*pair) in freq]
    eq, valid = showdown_equities(board, bb, btn)
    weights = valid * np.array([freq[hand_class(*s)] for s in btn])
    check = POT * eq
    called = (POT + 2*BET) * eq - BET
    # BTN betting gains A if BB always folds. BB can independently call each
    # private hand with probability y, adding y^T M x to BTN's total value.
    A = (weights * (POT - check)).sum(axis=0)
    M = weights * (called - POT)
    nbb, nbtn = weights.shape
    lp = linprog(c=np.r_[-A, -np.ones(nbb)],
                 A_ub=hstack([-csr_matrix(M),eye(nbb)]), b_ub=np.zeros(nbb),
                 bounds=[(0.,1.)]*nbtn + [(None,0.)]*nbb, method="highs-ds")
    if not lp.success:
        raise RuntimeError(lp.message)
    x = np.clip(lp.x[:nbtn],0,1)
    y = np.clip(-lp.ineqlin.marginals,0,1)
    # Certify the very frequencies exposed by the shipped, quantised table.
    x, y = np.round(x,4), np.round(y,4)
    check_ev = (weights * check).sum(axis=0) / weights.sum(axis=0)
    bet_ev = (weights * (POT + y[:,None] * (called - POT))).sum(axis=0) / weights.sum(axis=0)
    reach = weights @ x
    call_ev = np.divide((weights * (POT - called)) @ x, reach, out=np.zeros_like(reach), where=reach>0)
    def regret(p, advantage):
        return np.maximum(advantage,0) - p * advantage
    # Independent pure best response (for each private hand) on both sides.
    upper = weights.sum(axis=0) @ regret(x, bet_ev-check_ev)
    lower = reach @ regret(y, call_ev)
    gap = (upper + lower) / weights.sum()
    if gap > 0.0001 or np.max(regret(x,bet_ev-check_ev)) > 0.001 or np.max(regret(y,call_ev)[reach>1e-7]) > 0.001:
        raise RuntimeError(f"equilibrium check failed on {board_text}: {gap}")
    def pack(pairs,probs,v0,v1,mask):
        return [[52*a+b,round(float(p)*10000),round(float(c)*10000),round(float(v)*10000)]
                for (a,b),p,c,v,keep in zip(pairs,probs,v0,v1,mask) if keep]
    print(f"{board_text}  {len(btn)} BTN, {len(bb)} BB; best-response gap {gap:.3g} BB",flush=True)
    return {"BTN":pack(btn,x,check_ev,bet_ev,np.ones(nbtn)), "BB":pack(bb,y,np.zeros(nbb),call_ev,reach>1e-7)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check",action="store_true")
    args = parser.parse_args()
    with ProcessPoolExecutor(max_workers=2) as pool:
        solutions = dict(zip(BOARDS,pool.map(solve,BOARDS)))
    output = ("// Generated by scripts/generate-free-play-flops.py. Rows are combo, frequency, and two EVs (1/10000 BB).\n"
              + "var FreePlayFlopData = " + json.dumps(solutions,ensure_ascii=False,separators=(",",":")) + ";\n"
              + "if (typeof module !== 'undefined' && module.exports) module.exports = FreePlayFlopData;\n")
    asset = ROOT / "free-play-flop-data.js"
    if args.check:
        if asset.read_text() != output:
            raise SystemExit("Generated policies differ.")
    else:
        asset.write_text(output)

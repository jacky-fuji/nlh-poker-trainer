"""Solve weighted heads-up flop exercises with SciPy HiGHS, for offline use.

From the repository root, run python3 scripts/generate-position-solutions.py
or add --check to reproduce and compare position-solutions.js. The browser
does not load Python or SciPy. The checked-in LP solutions were generated
with scipy 1.17.0 and numpy 2.3.5.
"""

import argparse
import json
from itertools import combinations
from math import comb
from pathlib import Path

import numpy as np
from scipy.optimize import linprog


FACES = "23456789TJQKA"
SUITS = "♠♥♦♣"
DECK = tuple(face + suit for face in FACES for suit in SUITS)
CARD_ID = {name: index for index, name in enumerate(DECK)}
BOARDS = {
    "ace-high": "A♠ 7♦ 2♣",
    "connected": "9♠ 8♠ 6♦",
    "queen-pair": "Q♥ Q♦ 5♣",
    "wheel": "5♥ 4♦ 2♠",
    "monotone": "K♣ 8♣ 3♣",
    "broadway": "K♦ Q♣ J♥",
}
SPRS = (1, 4, 8)

# Relative ex-ante weights of exact combinations. These small ranges illustrate
# the model; they are held fixed across boards before dead-card removal.
SHARED = [
    ("A♠ K♠", 1), ("A♥ J♥", 2), ("A♦ 5♦", 2), ("K♣ Q♣", 2),
    ("Q♥ J♥", 2), ("J♦ T♦", 2), ("T♠ 9♠", 2), ("8♦ 7♦", 2),
    ("7♣ 6♣", 1), ("9♣ 9♥", 2), ("5♣ 5♠", 1), ("K♦ T♣", 1),
]
RANGES = {
    "BB": SHARED + [
        ("Q♣ 8♣", 2), ("9♥ 8♥", 2), ("6♠ 5♠", 2),
        ("4♥ 3♥", 1), ("2♣ 2♦", 2), ("J♣ 8♦", 1),
    ],
    "BTN": SHARED + [
        ("A♣ A♦", 2), ("Q♣ Q♠", 2), ("A♥ K♦", 1),
        ("K♥ T♥", 2), ("A♣ 9♣", 2), ("K♠ J♦", 1),
    ],
}
REACH_EPS = 1e-12
ACTION_EPS = 1e-10
RUNOUTS = comb(len(DECK) - 3 - 2 - 2, 2)


def available_range(board, seat):
    occupied = set(board)
    return [
        {"cards": cards.split(), "weight": weight}
        for cards, weight in RANGES[seat] if occupied.isdisjoint(cards.split())
    ]


def rank_lookup(mask):
    ranks = [rank for rank in range(14, 1, -1) if mask & (1 << (rank - 2))]
    straight = next(
        (high for high in range(14, 5, -1) if ((mask >> (high - 6)) & 31) == 31),
        5 if (mask & 0x100F) == 0x100F else 0,
    )
    return ranks, straight


RANKS, STRAIGHTS = zip(*(rank_lookup(mask) for mask in range(1 << 13)))


def score_seven(cards):
    """Direct Hold'em rank. Compare category, then kickers; ace can play low."""
    seen = pairs = trips = quads = 0
    suit_masks = [0, 0, 0, 0]
    for card in cards:
        bit = 1 << (card // 4)
        quads |= trips & bit
        trips |= pairs & bit
        pairs |= seen & bit
        seen |= bit
        suit_masks[card % 4] |= bit
    flush = next((mask for mask in suit_masks if mask.bit_count() >= 5), 0)
    if STRAIGHTS[flush]:
        category, ranks = 8, [STRAIGHTS[flush]]
    elif quads:
        top = RANKS[quads][0]
        category, ranks = 7, [top, RANKS[seen ^ (1 << (top - 2))][0]]
    elif trips and len(RANKS[pairs]) >= 2:
        top = RANKS[trips][0]
        category, ranks = 6, [top, RANKS[pairs ^ (1 << (top - 2))][0]]
    elif flush:
        category, ranks = 5, RANKS[flush][:5]
    elif STRAIGHTS[seen]:
        category, ranks = 4, [STRAIGHTS[seen]]
    elif trips:
        top = RANKS[trips][0]
        category, ranks = 3, [top, *RANKS[seen ^ (1 << (top - 2))][:2]]
    elif len(RANKS[pairs]) >= 2:
        high, low = RANKS[pairs][:2]
        kickers = seen ^ (1 << (high - 2)) ^ (1 << (low - 2))
        category, ranks = 2, [high, low, RANKS[kickers][0]]
    elif pairs:
        top = RANKS[pairs][0]
        category, ranks = 1, [top, *RANKS[seen ^ (1 << (top - 2))][:3]]
    else:
        category, ranks = 0, RANKS[seen][:5]
    # Fixed-width base 16 makes ordinary integer order match poker order.
    return (category << 20) | sum(rank << (16 - index * 4) for index, rank in enumerate(ranks))


def showdown_table(board, ranges):
    board_ids = tuple(CARD_ID[name] for name in board)
    runouts = list(combinations(sorted(set(range(52)) - set(board_ids)), 2))
    scores = {}
    for entry in ranges["BB"] + ranges["BTN"]:
        hand = tuple(entry["cards"])
        if hand in scores:
            continue
        hole = tuple(CARD_ID[name] for name in hand)
        fixed = board_ids + hole
        scores[hand] = np.array([
            -1 if turn in hole or river in hole else score_seven(fixed + (turn, river))
            for turn, river in runouts
        ])
    shape = (len(ranges["BB"]), len(ranges["BTN"]))
    table = np.full(shape, -1, dtype=int)
    for i, bb in enumerate(ranges["BB"]):
        for j, btn in enumerate(ranges["BTN"]):
            if not set(bb["cards"]).isdisjoint(btn["cards"]):
                continue
            first, second = scores[tuple(bb["cards"])], scores[tuple(btn["cards"])]
            legal = (first >= 0) & (second >= 0)
            assert np.count_nonzero(legal) == RUNOUTS
            wins = np.count_nonzero(legal & (first > second))
            ties = np.count_nonzero(legal & (first == second))
            table[i, j] = 2 * wins + ties
    return table


def sequence_payoffs(chance, equity, spr):
    """Reduced realization plans. BB chooses jam/check-fold/check-call per hand.
    BTN independently chooses fold/call facing a jam and check/jam after a check.
    The matrix contains BB's net payoff, weighted by the joint private deal.
    """
    rows, columns = chance.shape
    jam_pay = equity * (1 + 2 * spr) - spr
    matrix = np.zeros((3 * rows, 4 * columns))
    matrix[0::3, 0::4] = chance  # BB jams, BTN folds
    matrix[0::3, 1::4] = chance * jam_pay
    matrix[1::3, 2::4] = chance * equity  # check/check after either BB check plan
    matrix[2::3, 2::4] = chance * equity
    matrix[2::3, 3::4] = chance * jam_pay  # BB checks, BTN jams, BB calls
    return matrix


def solve_lp(matrix, bb_groups, btn_groups):
    """Maximin BB and minimax BTN over products of hand-specific simplexes.

    For fixed x, BTN can minimize independently in each of its information
    sets. One free variable per BTN group is its minimum contribution; impose
    Y.T @ v <= A.T @ x, maximize sum(v). Apply the dual construction for BTN.
    """
    n_bb, n_btn = matrix.shape
    bb_count, btn_count = len(bb_groups), len(btn_groups)
    opts = {"dual_feasibility_tolerance": 1e-9, "primal_feasibility_tolerance": 1e-9}
    bb = linprog(
        c=np.r_[np.zeros(n_bb), -np.ones(btn_count)],
        A_ub=np.c_[-matrix.T, btn_groups.T], b_ub=np.zeros(n_btn),
        A_eq=np.c_[bb_groups, np.zeros((bb_count, btn_count))], b_eq=np.ones(bb_count),
        bounds=[(0, None)] * n_bb + [(None, None)] * btn_count,
        method="highs-ds", options=opts,
    )
    btn = linprog(
        c=np.r_[np.zeros(n_btn), np.ones(bb_count)],
        A_ub=np.c_[matrix, -bb_groups.T], b_ub=np.zeros(n_bb),
        A_eq=np.c_[btn_groups, np.zeros((btn_count, bb_count))], b_eq=np.ones(btn_count),
        bounds=[(0, None)] * n_btn + [(None, None)] * bb_count,
        method="highs-ds", options=opts,
    )
    if not bb.success or not btn.success:
        raise RuntimeError(f"LP failed: BB {bb.message}; BTN {btn.message}")
    if abs(-bb.fun - btn.fun) > 1e-8:
        raise RuntimeError("LP bounds did not agree")
    return bb.x[:n_bb].reshape(-1, 3), btn.x[:n_btn].reshape(-1, 4), -bb.fun


def probability(value):
    if value < -ACTION_EPS or value > 1 + ACTION_EPS:
        raise ValueError(f"Invalid probability {value}")
    if value < ACTION_EPS:
        return 0.0
    if value > 1 - ACTION_EPS:
        return 1.0
    return float(value)


def number(value):
    value = round(float(value), 12)
    return int(value) if value.is_integer() else value


def entry(p, weights, share, action_values):
    reach = float(weights.sum())
    if reach <= REACH_EPS:
        return {"p": number(p), "reach": 0, "eq": None, "ev": None}
    ev = [float(weights @ action / reach) for action in action_values]
    advantage = ev[1] - ev[0]
    if (p > ACTION_EPS and advantage < -1e-7) or (p < 1 - ACTION_EPS and advantage > 1e-7):
        raise RuntimeError(f"Off-equilibrium policy p={p}, action EVs {ev}")
    return {"p": number(p), "reach": number(reach), "eq": number(weights @ share / reach),
            "ev": [number(value) for value in ev]}


def solve(chance, equity, spr):
    rows, columns = chance.shape
    matrix = sequence_payoffs(chance, equity, spr)
    bb_groups = np.kron(np.eye(rows), np.ones((1, 3)))
    btn_groups = np.kron(np.eye(2 * columns), np.ones((1, 2)))
    bb, btn, value_bb = solve_lp(matrix, bb_groups, btn_groups)
    bb_jam = np.array([probability(x) for x in bb[:, 0]])
    btn_call = np.array([probability(x) for x in btn[:, 1]])
    btn_jam = np.array([probability(x) for x in btn[:, 3]])
    bb_jam_pay = equity * (1 + 2 * spr) - spr
    btn_jam_pay = 1 - bb_jam_pay
    bb_call = np.zeros(rows)
    for i, (_, fold_sequence, call_sequence) in enumerate(bb):
        check = fold_sequence + call_sequence
        if check > ACTION_EPS:
            bb_call[i] = probability(call_sequence / check)
        else:
            # No realization mass here. Define the off-path strategy by a best
            # response to the opponent's published continuation when possible.
            bb_call[i] = float((chance[i] * btn_jam) @ bb_jam_pay[i] > 0)

    policy = {node: [] for node in ("bbOpen", "btnAfterCheck", "btnVsJam", "bbVsJam")}
    for i, probs in enumerate(chance):
        # Force a BB check, then choose one response to a BTN jam using the
        # conditional range. Never choose the better response per hidden hand.
        jam_reach = probs * btn_jam
        optimal_call = float(jam_reach @ bb_jam_pay[i] > 0)
        check_ev = (1 - btn_jam) * equity[i] + btn_jam * optimal_call * bb_jam_pay[i]
        shove_ev = (1 - btn_call) + btn_call * bb_jam_pay[i]
        policy["bbOpen"].append(entry(bb_jam[i], probs, equity[i], [check_ev, shove_ev]))
        policy["bbVsJam"].append(entry(bb_call[i], jam_reach * (1 - bb_jam[i]), equity[i],
                                       [np.zeros(columns), bb_jam_pay[i]]))
    for j, probs in enumerate(chance.T):
        eq = 1 - equity[:, j]
        jam_pay = btn_jam_pay[:, j]
        shove_ev = (1 - bb_call) + bb_call * jam_pay
        policy["btnAfterCheck"].append(entry(btn_jam[j], probs * (1 - bb_jam), eq, [eq, shove_ev]))
        policy["btnVsJam"].append(entry(btn_call[j], probs * bb_jam, eq, [np.zeros(rows), jam_pay]))
    return {"spr": spr, "valueBB": number(value_bb), "policy": policy}


def generate():
    result = []
    for name, flop in BOARDS.items():
        board = flop.split()
        ranges = {seat: available_range(board, seat) for seat in RANGES}
        table = showdown_table(board, ranges)
        bb_weights = [hand["weight"] for hand in ranges["BB"]]
        btn_weights = [hand["weight"] for hand in ranges["BTN"]]
        weights = np.outer(bb_weights, btn_weights)
        chance = weights * (table >= 0)
        chance = chance / chance.sum()
        assert np.all(chance.sum(0) > 0) and np.all(chance.sum(1) > 0)
        equity = np.maximum(table, 0) / (2 * RUNOUTS)
        models = [solve(chance, equity, spr) for spr in SPRS]
        counts = [[int(v) if v >= 0 else None for v in row] for row in table]
        result.append({"id": name, "board": board, "ranges": ranges, "bbHalfPots": counts, "models": models})
    return result


def render(solutions):
    compact = lambda value: json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    lines = ["// Generated by scripts/generate-position-solutions.py.", "var POSITION_SOLUTIONS = ["]
    blocks = []
    for case in solutions:
        content = [
            "  {", '    "id": ' + compact(case["id"]) + ', "board": ' + compact(case["board"]) + ",",
            '    "ranges": {', '      "BB": ' + compact(case["ranges"]["BB"]) + ",",
            '      "BTN": ' + compact(case["ranges"]["BTN"]), "    },",
            '    "bbHalfPots": [', ",\n".join("      " + compact(row) for row in case["bbHalfPots"]),
            "    ],", '    "models": [',
        ]
        models = []
        for model in case["models"]:
            nodes = []
            for node, entries in model["policy"].items():
                nodes.append('        "' + node + '": [\n' +
                             ",\n".join("          " + compact(item) for item in entries) + "\n        ]")
            models.append('      {"spr":' + compact(model["spr"]) + ',"valueBB":' + compact(model["valueBB"]) +
                          ',"policy":{\n' + ",\n".join(nodes) + "\n      }}")
        content.extend([",\n".join(models), "    ]", "  }"])
        blocks.append("\n".join(content))
    return "\n".join(lines + [",\n".join(blocks), "];", ""])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    solutions = generate()
    output = render(solutions)
    asset = Path(__file__).resolve().parents[1] / "position-solutions.js"
    if args.check:
        if not asset.exists() or asset.read_text() != output:
            raise SystemExit("Regenerate position-solutions.js using the documented SciPy/NumPy versions.")
    else:
        asset.write_text(output)
    print(f"{len(solutions)} boards, {sum(len(case['models']) for case in solutions)} equilibria.")

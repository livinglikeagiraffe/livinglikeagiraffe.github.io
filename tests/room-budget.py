import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'world'))
from budget import targets

parts = [(60000, 2, 1), (60000, 1, 4), (20, 3, 1)]
ratios = targets(parts)
assert ratios[2] == 1
assert ratios[1] > ratios[0]
total = sum(r * c * n for r, (c, n, _) in zip(ratios, parts))
assert 30000 < total <= 46000
assert targets([(512, 3, 1)]) == [1]
assert targets([]) == []

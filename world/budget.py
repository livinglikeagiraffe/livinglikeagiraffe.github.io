"""Allocate triangles independently of room names and other rooms."""
from math import sqrt


def targets(parts, base=30000, adaptive=True):
    # Each linked copy contributes to the exported geometry. Keep the same
    # upper bound for every room while spending less in sparse scenes.
    total = sum(count * copies for count, copies, _ in parts)
    budget = base + min(16000, int(28 * sqrt(max(0, total - base)))) if adaptive else base
    if total <= budget:
        return [1.] * len(parts)

    def ratios(scale):
        return [min(1., max(24 / max(count, 1), scale * weight))
                for count, _, weight in parts]

    low, high = 0., 1.
    for _ in range(30):
        mid = (low + high) / 2
        if sum(r * count * copies for r, (count, copies, _) in zip(ratios(mid), parts)) > budget:
            high = mid
        else:
            low = mid
    return ratios(low)

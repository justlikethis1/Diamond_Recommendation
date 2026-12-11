"""A small online learner for the demo: logistic regression on tag features.

It starts with no knowledge and learns from the real swipes in one browser. It is
a demonstration of the feedback loop. It is not a trained production model, and it
makes no claim about sales or demand.
"""

import math

WEIGHT_LABELS = {
    "style:minimal": "Minimal", "style:romantic": "Romantic", "style:bold": "Bold",
    "metal:gold": "Warm gold", "metal:rose": "Rose gold", "metal:silver": "Silver",
    "texture:smooth": "Smooth", "texture:organic": "Organic curves", "texture:geometric": "Geometric lines",
    "occasion:daily": "Everyday", "occasion:special": "Milestone", "occasion:social": "Party",
}


def _sigmoid(value):
    return 1 / (1 + math.exp(-max(-30.0, min(30.0, value))))


def _score(weights, bias, tags):
    return bias + sum(weights.get(tag, 0.0) for tag in tags) / max(1, len(tags))


def _train(decisions, epochs=80, rate=0.6):
    """Gradient descent on the log loss. Small data, so the whole set is replayed."""
    weights, bias = {}, 0.0
    for _ in range(epochs):
        for decision in decisions:
            tags = decision["tags"]
            if not tags:
                continue
            error = _sigmoid(_score(weights, bias, tags)) - (1.0 if decision["like"] else 0.0)
            for tag in tags:
                weights[tag] = weights.get(tag, 0.0) - rate * error / len(tags)
            bias -= rate * error
    return weights, bias


def summarise(decisions):
    """Guess each swipe after learning from the earlier ones, then report the result."""
    grades = []
    for index in range(2, len(decisions)):
        weights, bias = _train(decisions[:index])
        grades.append({"design": decisions[index]["design"],
                       "guess": _sigmoid(_score(weights, bias, decisions[index]["tags"])),
                       "liked": decisions[index]["like"]})
    weights, _bias = _train(decisions)
    strongest = sorted(((weight, tag) for tag, weight in weights.items() if abs(weight) > 0.02), reverse=True)[:5]
    last = grades[-1] if grades else None
    return {
        "decisions": len(decisions),
        "weights": [{"label": WEIGHT_LABELS.get(tag, tag.split(":")[-1].title()), "value": round(weight, 2)}
                    for weight, tag in strongest],
        "graded": len(grades),
        "hits": sum(1 for item in grades if (item["guess"] >= 0.5) == item["liked"]),
        "last": None if last is None else {
            "design": last["design"], "guess": round(last["guess"] * 100), "liked": last["liked"]},
    }

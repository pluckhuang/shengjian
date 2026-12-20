"""Listen to the finished take without giving the recognizer the intended mood."""
import numpy as np

from scene import LABELS, MODELS, validate_style

RATE = 16000
FOLDER = MODELS / "emotion2vec-plus-base-onnx"


def recognize_emotion(samples):
    import onnxruntime as ort

    labels = (FOLDER / "labels.txt").read_text().splitlines()
    with (FOLDER / "classifier.bin").open("rb") as file:
        rows, width = np.fromfile(file, dtype="<i4", count=2)
        if (rows, width) != (len(labels), 768):
            raise ValueError("Unexpected emotion classifier dimensions")
        weights = np.fromfile(file, dtype="<f4", count=rows * width).reshape(rows, width)
        bias = np.fromfile(file, dtype="<f4", count=rows)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    model = ort.InferenceSession(str(FOLDER / "model.onnx"), options, providers=["CPUExecutionProvider"])
    # Equal-length windows bound attention memory and avoid a tiny last segment.
    parts = np.array_split(samples, max(1, int(np.ceil(len(samples) / (RATE * 10)))))
    predictions = []
    for part in parts:
        if np.sqrt(np.mean(part**2)) < .002:
            continue
        features = model.run(None, {"input": part[None].astype(np.float32)})[0]
        pooled = features.reshape(-1, width).mean(axis=0)
        logits = weights @ pooled + bias
        scores = np.exp(logits - logits.max())
        predictions.append(scores / scores.sum())
    if not predictions:
        return {}
    mean = np.mean(predictions, axis=0)
    if not np.all(np.isfinite(mean)):
        return {}
    return {LABELS[key]: float(score) for key, score in zip(labels, mean)}


def judge_emotion(samples, target):
    validate_style(target)
    report = {"target": target, "heard": None, "score": None, "state": "unavailable"}
    if len(samples) < RATE or np.sqrt(np.mean(samples**2)) < .002:
        return report
    try:
        scores = recognize_emotion(samples)
    except Exception:  # Native ONNX failures must not discard the other checks.
        return report
    if not scores:
        return report
    best, second = sorted(scores, key=scores.get, reverse=True)[:2]
    ambiguous = best in {"不确定", "其他"} or scores[best] < .45 or scores[best]-scores[second] < .12
    state = "uncertain" if ambiguous else ("match" if best == target else "mismatch")
    report.update(heard=best, score=round(scores[target], 4), state=state)
    return report

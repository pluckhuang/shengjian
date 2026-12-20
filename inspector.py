"""Review the full generated WAV on the Mac with the same Whisper as recording import."""
from difflib import SequenceMatcher
import io
import json
import sys
import unicodedata

import numpy as np
from pypinyin import Style, lazy_pinyin

RATE = 16000
FRAME = 320  # 20 ms


def letters(text):
    return "".join(c for c in unicodedata.normalize("NFKC", text).casefold() if c.isalnum())


def sounds(text):
    # Keep one comparison token per character, including non-Chinese input.
    tokens = lazy_pinyin(text, style=Style.TONE3, errors=list)
    return tokens if len(tokens) == len(text) else list(text)


def finding(kind, start, message, *, characters=None):
    issue = {"kind": kind, "start": round(float(start), 2), "message": message}
    if characters is not None:
        issue["characters"] = characters
    return issue


def compare(script, words):
    expected = letters(script)
    chars, times = [], []
    for word in words:
        value = letters(word.word)
        chars.extend(value)
        times.extend([word.start] * len(value))
    heard = "".join(chars)
    if not heard or not expected:
        return [finding("unclear", 0, "未能识别出可对照的内容，请听完整段配音。")]
    if expected == heard:
        return []

    target = sounds(expected)
    actual = sounds(heard)
    issues = []
    for tag, i, end_i, j, end_j in SequenceMatcher(None, target, actual, autojunk=False).get_opcodes():
        if tag == "equal" or expected[i:end_i] == heard[j:end_j]:
            continue
        before = expected[i:end_i]
        after = heard[j:end_j]
        at = times[j] if j < len(times) else words[-1].end
        if tag == "delete":
            issues.append(finding("missing", at, f"疑似漏读「{before}」", characters=len(before)))
        elif tag == "insert":
            extra = actual[j:end_j]
            for size in range(1, len(extra) + 1):
                unit = extra[:size]
                if len(extra) % size or unit * (len(extra) // size) != extra:
                    continue
                previous = actual[max(0, j-size):j] == unit
                following = actual[end_j:end_j+size] == unit
                if previous or following:
                    if not previous:
                        at = times[j+size]
                    issues.append(finding("repeat", at, f"疑似重复「{after[:size]}」", characters=len(after)))
                    break
            else:
                issues.append(finding("extra", at, f"疑似多读「{after}」", characters=len(after)))
        else:
            issues.append(finding("different", at, f"台词是「{before}」，听写为「{after}」",
                                  characters=max(len(before), len(after))))
    return issues


def hidden_repeat(samples, words):
    """Find near-identical audio even when Whisper collapsed a loop into one phrase."""
    from scipy.spatial import cKDTree

    # Compare 0.48 s of spectral shape at a time. Ignore gain and silent windows.
    if len(samples) < RATE:
        return None
    hop = RATE // 100
    windows = np.lib.stride_tricks.sliding_window_view(samples, 640)[::hop]
    spectrum = np.abs(np.fft.rfft(windows * np.hanning(640), axis=1)[:, 1:241])
    bands = np.sqrt(spectrum.reshape(-1, 16, 15).sum(axis=2))
    bands /= np.maximum(np.linalg.norm(bands, axis=1, keepdims=True), 1e-6)
    bands[np.mean(windows ** 2, axis=1) < .002 ** 2] = 0
    patterns = np.lib.stride_tricks.sliding_window_view(bands, 45, axis=0)[:, :, ::4]
    tree = cKDTree(patterns.reshape(len(patterns), -1))
    anchors = np.arange(0, len(patterns), 10)
    distances, indices = tree.query(tree.data[anchors], k=6, distance_upper_bound=.65)
    earliest = None
    for row, first in enumerate(anchors):
        if np.count_nonzero(patterns[first, 0]) < 8:
            continue
        for distance, second in zip(distances[row], indices[row]):
            if not np.isfinite(distance) or second - first < 48:
                continue
            # If both copies were actually transcribed, compare() already checked the script.
            if both_transcribed(first / 100, second / 100, words):
                continue
            if earliest is None or second < earliest:
                earliest = second
    if earliest is not None:
        return finding("repeat", earliest / 100, "这段声音与前面高度相似，疑似重复播放")
    return None


def both_transcribed(first, second, words):
    def nearby(at):
        return letters("".join(w.word for w in words
                               if at - .12 <= (w.start + w.end) / 2 <= at + .60))
    left, right = nearby(first), nearby(second)
    if not left or not right:
        return False
    match = SequenceMatcher(None, left, right, autojunk=False).find_longest_match()
    return match.size >= min(2, len(left), len(right))


def rhythm(samples, words):
    # Use the waveform for pauses. Word timestamps often absorb surrounding silence.
    frames = samples[:len(samples) // FRAME * FRAME].reshape(-1, FRAME)
    volume = np.sqrt(np.mean(frames ** 2, axis=1))
    threshold = max(.002, .04 * np.percentile(volume, 95))
    active = np.flatnonzero(volume > threshold)
    if not len(active):
        return [finding("unclear", 0, "没有检测到清晰的人声。")]
    issues = []
    boundaries = np.r_[-1, active, len(volume)]
    for index in np.flatnonzero(np.diff(boundaries) - 1 >= 60):
        start = (boundaries[index] + 1) * FRAME / RATE
        duration = (boundaries[index+1] - boundaries[index] - 1) * FRAME / RATE
        label = "停顿"
        if index == 0:
            label = "开头静音"
        elif index == len(active):
            label = "结尾静音"
        issues.append(finding("pause", start, f"{label}约 {duration:.1f} 秒，请确认节奏"))
    # A quick burst in a Mandarin sentence can make even a correct transcript hard to follow.
    syllables = [w for w in words for c in letters(w.word) if "\u4e00" <= c <= "\u9fff"]
    last_end = -1
    for first, last in zip(syllables, syllables[8:]):
        span = last.end - first.start
        if first.start >= last_end and 0 < span < 1.0:
            issues.append(finding("fast", first.start, "这段语速偏快，请确认能否听清"))
            last_end = last.end + .5
    return issues


def inspect(samples, script, segments):
    transcript = "".join(segment.text for segment in segments).strip()
    words = [word for segment in segments for word in (segment.words or [])]
    issues = rhythm(samples, words)
    if not any(item["kind"] == "unclear" for item in issues):
        differences = compare(script, words)
        issues.extend(differences)
        if not any(item["kind"] in {"repeat", "unclear"} for item in differences):
            repeated = hidden_repeat(samples, words)
            if repeated:
                issues.append(repeated)
    if any(item["kind"] == "unclear" for item in issues):
        status = "incomplete"
    elif issues:
        status = "review"
    else:
        status = "clear"
    return {"status": status, "transcript": transcript,
            "issues": sorted(issues, key=lambda item: item["start"])}


if __name__ == "__main__":
    from transcribe import recognize
    from faster_whisper.audio import decode_audio

    header = json.loads(sys.stdin.buffer.readline())
    reference = sys.stdin.buffer.read(header["reference_bytes"])
    # Generated WAVs may exceed the 12-second limit on individual reference clips.
    samples = decode_audio(io.BytesIO(sys.stdin.buffer.read()), sampling_rate=RATE)
    segments = recognize(samples, timestamps=True)
    report = inspect(samples, header["script"], segments)
    if reference:
        from voice_quality import assess

        original = decode_audio(io.BytesIO(reference), sampling_rate=RATE)
        words = [word for segment in segments for word in (segment.words or [])]
        report["voice"] = assess(original, samples, header["original"], header["script"], words)
    if header.get("emotion"):
        from emotion_review import judge_emotion
        report["emotion"] = judge_emotion(samples, header["emotion"])
    print(json.dumps(report, ensure_ascii=False))

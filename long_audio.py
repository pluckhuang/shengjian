"""Read a seekable local upload on stdin. Return only selected mono WAV fragments."""
import base64
import json
import subprocess
import sys
from tempfile import TemporaryFile

import numpy as np
from faster_whisper.vad import VadOptions, get_speech_timestamps
from scipy.signal import correlate, resample_poly

from engine import FFMPEG, RATE, wav_bytes
from voice_quality import embedding, speaker_session

MAX_SECONDS = 1800
MAX_CLIP = 8.5
MIN_CLIP = 2.7


def speech_ranges(audio):
    # Keep VAD inference bounded even for a 30-minute file. Merge adjacent blocks.
    step = 60 * RATE
    settings = VadOptions(threshold=.55, min_speech_duration_ms=260,
                          min_silence_duration_ms=220, speech_pad_ms=85)
    ranges = []
    for offset in range(0, len(audio), step):
        block = resample_poly(audio[offset:offset + step], 2, 3)
        for span in get_speech_timestamps(block, settings):
            start = offset + int(span['start']) * 3 // 2
            end = min(len(audio), offset + int(span['end']) * 3 // 2)
            if ranges and start - ranges[-1][1] < .08 * RATE:
                ranges[-1] = (ranges[-1][0], end)
            else:
                ranges.append((start, end))
    return ranges


def segments(audio, ranges):
    # Long continuous speech: find a local energy minimum near a phrase boundary.
    limit = int(MAX_CLIP * RATE)
    units = []
    for start, end in ranges:
        while end - start > limit:
            middle = start + min(7 * RATE, (end - start) // 2)
            frame = RATE // 50
            left = middle - RATE
            region = audio[left:middle + RATE].reshape(-1, frame)
            cut = left + int(np.argmin(np.mean(region ** 2, axis=1))) * frame + frame // 2
            units.append((start, cut))
            start = cut
        units.append((start, end))
    # Combine short phrases only across brief pauses.
    for index, (start, end) in enumerate(units):
        speech = end - start
        for k in range(index, len(units)):
            a, b = units[k]
            if b - start > limit or a - end > .45 * RATE:
                break
            if k > index:
                speech += b - a
                end = b
            if speech >= MIN_CLIP * RATE and speech >= .76 * (end - start):
                yield start, end


def quality(x):
    frame = RATE // 50
    frames = x[:len(x)//frame*frame].reshape(-1, frame)
    rms = np.sqrt(np.mean(frames ** 2, axis=1))
    quiet, loud = np.percentile(rms, [12, 92])
    clipping = np.mean(np.abs(x) >= .99)
    if loud < .009 or clipping > .015:
        return None
    active = frames[rms > loud * .12]
    if len(active) < 70:
        return None
    power = np.abs(np.fft.rfft(active[::3] * np.hanning(frame)))[:, 2:151] ** 2 + 1e-10
    flatness = np.median(np.exp(np.mean(np.log(power), axis=1)) / np.mean(power, axis=1))
    contrast = 20 * np.log10(loud / max(quiet, 1e-5))
    if contrast < 6 or flatness > .26:
        return None
    return (min(contrast, 30) - 45 * flatness - 800 * clipping +
            12 * len(active) / len(frames) - 1.5 * abs(len(x) / RATE - 6))


def repeated_audio(left, right):
    # Detect literal repeats, not two different lines delivered by the same speaker.
    x, y = left[::6], right[::6]
    norm = np.linalg.norm(x) * np.linalg.norm(y)
    return np.max(correlate(x, y, method="fft")) > .88 * norm


def choose(audio):
    spans = speech_ranges(audio)
    candidates = []
    for start, end in segments(audio, spans):
        score = quality(audio[start:end])
        if score is not None:
            candidates.append((score, start, end))
    if not candidates:
        raise ValueError("没有找到足够清晰的连续人声。请换一段单人说话、背景较安静的录音。")
    # Avoid filling the shortlist with overlapping versions of the same sentence.
    shortlist = []
    for candidate in sorted(candidates, reverse=True):
        _, start, end = candidate
        if all(end <= a or start >= b for _, a, b in shortlist):
            shortlist.append(candidate)
        if len(shortlist) == 20:
            break
    if len(shortlist) > 1:
        session = speaker_session()
        vectors = np.stack([embedding(session, resample_poly(audio[a:b], 2, 3))
                            for _, a, b in shortlist])
        similarity = vectors @ vectors.T
        support = (similarity >= .55).sum(axis=1)
        anchor = int(np.argmax(support))
        group = [anchor]
        for i in range(len(shortlist)):
            if i == anchor or any(similarity[i, j] < .55 for j in group):
                continue
            _, a, b = shortlist[i]
            if any(repeated_audio(audio[a:b], audio[shortlist[j][1]:shortlist[j][2]]) for j in group):
                continue
            group.append(i)
            if len(group) == 3:
                break
        shortlist = [shortlist[i] for i in group]
    clips = []
    for _, start, end in sorted(shortlist, key=lambda item: item[1]):
        x = np.array(audio[start:end])
        x *= .85 / np.max(np.abs(x))
        fade = np.linspace(0, 1, RATE // 100)
        x[:len(fade)] *= fade
        x[-len(fade):] *= fade[::-1]
        clips.append(dict(start=round(start/RATE, 2), end=round(end/RATE, 2),
                          audio=base64.b64encode(wav_bytes(x)).decode()))
    return dict(duration=round(len(audio)/RATE, 2), speechRanges=len(spans), clips=clips)


def process(source):
    with TemporaryFile() as pcm:
        command = [FFMPEG, '-v', 'error', '-nostdin', '-protocol_whitelist', 'fd', '-i', 'fd:',
                   '-map', '0:a:0', '-t', str(MAX_SECONDS+1), '-ac', '1', '-ar', str(RATE),
                   '-af', 'highpass=f=65', '-f', 'f32le', 'pipe:1']
        result = subprocess.run(command, stdin=source, stdout=pcm, stderr=subprocess.DEVNULL, timeout=150)
        size = pcm.tell()
        if result.returncode or not size:
            raise ValueError("无法读取录音，请使用有效的 WAV、MP3 或 M4A 文件。")
        if size > 4 * RATE * MAX_SECONDS:
            raise ValueError("录音超过 30 分钟，请提供更短的文件。")
        audio = np.memmap(pcm, dtype='<f4', mode='r')
        if len(audio) < RATE * MIN_CLIP or not np.isfinite(audio).all():
            raise ValueError("录音太短或音频异常，请换一段清晰录音。")
        return choose(audio)


if __name__ == '__main__':
    try:
        print(json.dumps(process(sys.stdin.buffer)))
    except ValueError as exc:
        print(json.dumps({'error': str(exc)}))

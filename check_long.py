"""Exercise long audio with synthetic silence, hiss and Mac demo speech only."""
import base64
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryFile

import numpy as np
from engine import FFMPEG, RATE, decode, wav_bytes
from long_audio import process, choose

if __name__ == "__main__":
    speech = [decode(Path(f'demo/{i}.wav').read_bytes()) for i in [1,2,3]]
    noise = np.random.default_rng(8).normal(0,.12, RATE * 6).astype(np.float32)
    silence = np.zeros(RATE*4,dtype=np.float32)
    for sample in [noise,silence]:
        try:
            choose(sample)
        except ValueError:
            continue
        raise AssertionError('必须拒绝纯噪声和静音')
    long = np.concatenate([silence,noise,silence,*speech,silence,noise,silence,*speech,
                           np.tile(silence,35),speech[0],noise,silence])
    raw = wav_bytes(long)
    assert len(raw)>8000000
    if len(sys.argv)>1:
        Path(sys.argv[1]).write_bytes(raw)
    with TemporaryFile() as source:
        source.write(raw)
        source.seek(0)
        data = process(source)
        print('时长',data['duration'],'选段',[(c['start'],c['end']) for c in data['clips']])
        assert 1 <= len(data['clips']) <= 3
        assert all(c['start']>13 and 2.6<=c['end']-c['start']<=8.51 for c in data['clips'])
        for c in data['clips']:
            decode(base64.b64decode(c['audio']))
    with TemporaryFile() as mp4:
        subprocess.run([FFMPEG,'-v','error','-i','demo/source.wav','-c:a','aac','-f','mp4','fd:'],
                       stdout=mp4,check=True)
        mp4.seek(0)
        assert process(mp4)['clips']

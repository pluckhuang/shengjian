import sys
import time
from engine import Synthesizer,prepare,inspect_output
from demo_test import DEMO,payload
from check_director import SCRIPT
import base64
import json

if __name__ == "__main__":
    engine = Synthesizer()
    data = payload()
    data['text'] = SCRIPT
    ref,transcript,text = prepare(data)
    for emotion in ('喜悦','悲伤','愤怒'):
        for attempt in range(1,4):
            start = time.monotonic()
            raw = engine.generate(ref,transcript,text,emotion,attempt)
            name = f'剧情-{emotion}-{attempt}'
            (DEMO / (name+'.wav')).write_bytes(raw)
            print(name,'duration',len(raw)/48000,'time',time.monotonic()-start,flush=True)
            report = inspect_output(dict(data, emotion=emotion, audio=base64.b64encode(raw)))
            print(report,flush=True)
            (DEMO / (name+'.json')).write_text(json.dumps(report,ensure_ascii=False,indent=2))
            if (report.get('emotion',{}).get('state')=='match' and report['status']=='clear'
                    and (report['voice']['similarity'] or 0)>=.6 and (report['voice']['naturalness'] or 0)>=75):
                break

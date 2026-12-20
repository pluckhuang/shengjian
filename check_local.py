import http.client
import json
import wave
import io
from demo_test import DEMO,payload

def post(route, raw, status=200, origin='http://127.0.0.1:18746'):
    con = http.client.HTTPConnection("127.0.0.1",18746,timeout=150)
    con.request("POST",route,raw,{"X-Shengjian":"1", "Origin":origin})
    response = con.getresponse()
    data = response.read()
    assert response.status == status, (response.status, data[:200])
    con.close()
    return data
def synth(data, status=200):
    return post("/synthesize",json.dumps(data).encode(),status)
if __name__ == "__main__":
    post("/synthesize", b"{}",403,"https://example.com")
    synth(dict(payload(),consent=False),400)
    synth(dict(payload(),clips=[]),400)
    synth(dict(payload(),text=""),400)
    post("/transcribe",b"not audio",400)
    print("拒绝外站请求、无授权、无录音、空台词、无效音频")
    def transcribe(audio):
        return json.loads(post("/transcribe",audio))["message"]
    print("输入",transcribe((DEMO/'1.wav').read_bytes()))
    for n, sentence in [(3,"今天的故事就讲到这里。晚安，明天见。"),(1,"明天早晨，我们一起去海边看日出吧。")]:
        data = payload()
        data.update(text=sentence, clips=data['clips'][:n])
        out = synth(data)
        with wave.open(io.BytesIO(out)) as w:
            assert w.getnchannels()==1 and w.getframerate()==24000 and w.getnframes()>24000
            print(n, sentence,w.getnframes()/24000,transcribe(out))
        (DEMO/f"check{n}.wav").write_bytes(out)

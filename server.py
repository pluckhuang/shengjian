from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import threading
import traceback
import subprocess
from tempfile import TemporaryFile
import webbrowser
import sys

from urllib.parse import quote
from feedback import retry_plan
import voice_library
from engine import WHISPER_PY, prepare_reference, wav_bytes
from scene import Director, validate_style
from engine import decode, Synthesizer, inspect_output, prepare, refine_take, transcribe

BASE = Path(__file__).resolve().parent
PORT = 18746
ADDRESS = f"127.0.0.1:{PORT}"
URL = f"http://{ADDRESS}"
ASSETS = {
    **{f"/take{n}.wav": (f"demo/{n}.wav", "audio/wav") for n in (1, 2, 3)},
    "/": ("index.html", "text/html; charset=utf-8"),
    "/narration.js": ("narration.js", "text/javascript; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/demo.wav": ("demo/output.wav", "audio/wav"),
    "/source.wav": ("demo/source.wav", "audio/wav"),
}
engine = Synthesizer()
director = Director()
worker = ThreadPoolExecutor(max_workers=1)
busy = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    def reply(self, data, content_type, status=200, note=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; media-src 'self' blob:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'")
        if note:
            self.send_header("X-Adjustment", quote(note))
        self.end_headers()
        self.wfile.write(data)

    def message(self, msg, code=400):
        self.reply(json.dumps({"message": msg}, ensure_ascii=False).encode(), "application/json", code)

    def do_GET(self):
        if self.headers.get("Host") != ADDRESS or self.path not in ASSETS:
            return self.send_error(404)
        filename, mime = ASSETS[self.path]
        path = BASE / filename
        if not path.is_file():
            return self.send_error(404)
        self.reply(path.read_bytes(), mime)

    def voices(self, data):
        action = data["action"]
        key = data.get("id")
        if action == "preview":
            samples, _ = voice_library.load(key)
            return self.reply(wav_bytes(samples), "audio/wav")
        if action == "save":
            samples, transcript = prepare_reference(data)
            key = voice_library.save(data["name"], samples, transcript, len(data["clips"]))
        elif action == "rename":
            voice_library.rename(key, data["name"])
        elif action == "delete":
            voice_library.delete(key)
            key = None
        elif action != "list":
            raise ValueError("未知的声音库操作。")
        result = {"id":key, "voices":voice_library.entries()}
        self.reply(json.dumps(result).encode(), "application/json")

    def long_audio(self, length):
        if self.headers.get("X-Voice-Consent") != "1":
            return self.message("请先确认你有权使用这段录音。", 403)
        with TemporaryFile() as upload:
            while length:
                chunk = self.rfile.read(min(length, 1024 * 1024))
                if not chunk:
                    raise ValueError("文件未上传完整，请重新导入。")
                upload.write(chunk)
                length -= len(chunk)
            upload.seek(0)
            result = subprocess.run([str(WHISPER_PY), str(BASE / "long_audio.py")],
                                    stdin=upload, stdout=subprocess.PIPE, check=True, timeout=300)
        data = json.loads(result.stdout)
        if "error" in data:
            return self.message(data["error"])
        self.reply(result.stdout, "application/json")

    def do_POST(self):
        if (self.headers.get("Host") != ADDRESS or self.headers.get("Origin") != URL
                or self.headers.get("X-Shengjian") != "1"):
            return self.send_error(403)
        if self.path not in ("/long-audio", "/voices", "/synthesize", "/transcribe", "/validate", "/inspect", "/direct"):
            return self.send_error(404)
        length = self.headers.get("Content-Length", "")
        # The review request includes the reference clips and the full generated WAV.
        limit = 40_000_000 if self.path in ("/inspect", "/synthesize") else 35_000_000
        if self.path == "/long-audio":
            limit = 256_000_000
        if not length.isdigit() or not 0 < int(length) <= limit:
            if self.path == "/long-audio":
                return self.message("请导入不超过 256 MB 的录音。", 413)
            return self.message("文件太大，请每段控制在 8 MB 内。", 413)
        if self.path == "/voices":
            self.connection.settimeout(60)
            try:
                self.voices(json.loads(self.rfile.read(int(length))))
            except (KeyError, TypeError, AttributeError, ValueError) as exc:
                self.message(str(exc) if isinstance(exc, ValueError) and str(exc)[:1] > "z" else "请核对声音名称和录音。")
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception:
                self.message("无法读写本机声音库，请检查磁盘空间和目录权限。", 500)
            return
        # A follow-up segment can arrive just before the previous response releases the lock.
        if not busy.acquire(timeout=.75):
            return self.message("正在处理另一段录音，请稍后重试。", 409)
        try:
            self.connection.settimeout(60)
            if self.path == "/long-audio":
                return self.long_audio(int(length))
            body = self.rfile.read(int(length))
            if self.path == "/validate":
                decode(body)
                return self.message("录音可用", 200)
            if self.path == "/transcribe":
                return self.message(transcribe(body), 200)
            if self.path == "/inspect":
                report = inspect_output(json.loads(body))
                return self.reply(json.dumps(report).encode(), "application/json")
            data = json.loads(body)
            if self.path == "/direct":
                plan = worker.submit(director.analyze, data).result()
                return self.reply(json.dumps(plan).encode(), "application/json")
            args = prepare(data)
            emotion = validate_style(data["emotion"]) if data.get("emotion") else None
            history = data.get("feedback", [])
            plan = retry_plan(emotion, history)
            attempt = data.get("attempt", 1)
            if attempt not in (1, 2, 3) or (history and len(history) != attempt - 1):
                raise ValueError("配音次数无效。")
            if "baseAudio" in data and history:
                result, note = worker.submit(refine_take, args[0], data).result()
                return self.reply(result, "audio/wav", note=note)
            result = worker.submit(engine.generate, *args, emotion, attempt, plan).result()
            self.reply(result, "audio/wav", note=plan.get("note"))
        except (KeyError, TypeError, AttributeError, ValueError) as exc:
            self.message(str(exc) if isinstance(exc, ValueError) and str(exc)[:1] > "z" else "请检查录音、原文和台词。")
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            traceback.print_exc()
            if self.path == "/long-audio":
                self.message("长录音分析中断，请检查文件或换一段录音。", 500)
            elif self.path == "/direct":
                self.message("剧情分析不可用。你可以手动选择角色情绪。", 500)
            else:
                self.message("配音失败，请缩短录音或台词，再试一次。", 500)
        finally:
            busy.release()


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"声间已启动  {URL}  按 Control+C 退出", flush=True)
    if "--open" in sys.argv:
        webbrowser.open(URL)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()

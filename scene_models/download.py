import concurrent.futures
import hashlib
import json
from pathlib import Path
import subprocess
import time

BASE = Path(__file__).resolve().parent
MODELS = ['VoxCPM2-4bit', 'Qwen3-1.7B-4bit', 'emotion2vec-plus-base-onnx']


def download(entry):
    path, sources, start, end = entry
    if path.exists() and path.stat().st_size == end-start:
        return path
    for trial in range(6):
        url = sources[trial//3 % len(sources)]
        args = ['curl','-fLsS','--connect-timeout','20','--max-time','185']
        if path.suffix.startswith('.part'):
            args += ['--range', f'{start}-{end-1}']
        result = subprocess.run([*args, url, '-o', str(path)])
        if result.returncode == 0 and path.stat().st_size == end-start:
            print(path.name, end-start, flush=True)
            return path
        time.sleep(1)
    raise RuntimeError(path)


def verified(path, meta):
    if not path.exists() or path.stat().st_size != meta['size']:
        return False
    if 'lfs' in meta:
        with path.open('rb') as f:
            return hashlib.file_digest(f,'sha256').hexdigest() == meta['lfs']['sha256']
    data = path.read_bytes()
    return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest() == meta['blobId']


def main():
    tasks, files = [], []
    for name in MODELS:
        model = json.loads((BASE / (name + '.json')).read_text())
        folder = BASE / name
        folder.mkdir(exist_ok=True)
        for item in model['siblings']:
            file = item['rfilename']
            if file.startswith('.') or file.endswith(('.wav','.md')):
                continue
            target = folder / file
            if verified(target, item):
                continue
            sources = [f'https://huggingface.co/{model["id"]}/resolve/{model["sha"]}/{file}']
            if model['id'].startswith('mlx-community/') and item['size'] > 1000000:
                sources.insert(0, f'https://modelscope.cn/models/{model["id"]}/resolve/master/{file}')
            parts = []
            size = item['size']
            step = 48*1024**2
            for i in range(0,size,step):
                part = folder / (file + f'.part{i//step:02d}') if size>step else target
                tasks.append((part,sources,i,min(i+step,size)))
                parts.append(part)
            files.append((item,target,parts))
    tasks.sort(key=lambda t:(t[3]-t[2]>20000000, t[2]))
    with concurrent.futures.ThreadPoolExecutor(7) as pool:
        jobs={t[0]:pool.submit(download,t) for t in tasks}
        for item,target,parts in sorted(files,key=lambda f:f[0]['size']):
            for p in parts:
                jobs[p].result()
            if len(parts)>1:
                with target.open('wb') as out:
                    for part in parts:
                        out.write(part.read_bytes())
            if not verified(target,item):
                raise RuntimeError(f'Checksum mismatch: {target}')
            print('OK',target,flush=True)
            if len(parts)>1:
                for part in parts:
                    part.unlink()

if __name__ == '__main__':
    main()

"""Fetch only the allowlisted public Qwen files. Never execute repository code."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
MODEL = HERE.parents[1] / 'build/lora-lab/Qwen3.5-4B'


def verify(path, item):
    if not path.is_file() or path.stat().st_size != item['Size']:
        return False
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest() == item['Sha256']


def fetch(offline=False):
    MODEL.mkdir(parents=True, exist_ok=True)
    files = json.loads((HERE / 'qwen35-files.json').read_text())
    for item in sorted(files, key=lambda f: f['Size']):
        path = MODEL / item['Name']
        if path.resolve().parent != MODEL.resolve():
            raise ValueError("Invalid manifest path")
        if not verify(path, item):
            if offline or path.exists():
                raise ValueError(f'Missing or mismatched file: {path}')
            tmp = path.with_suffix(path.suffix+'.part')
            if not tmp.exists() or tmp.stat().st_size < item['Size']:
                print('Downloading', path.name, item['Size'], flush=True)
                subprocess.run(['curl.exe','--fail','--silent','--show-error','--location',
                    '--proto','=https','--retry','4','--connect-timeout','30','--speed-limit','1024',
                    '--speed-time','90','--continue-at','-','--output',str(tmp),
                    'https://www.modelscope.cn/models/Qwen/Qwen3.5-4B/resolve/master/'+path.name],
                    check=True)
            if not verify(tmp, item):
                raise ValueError('SHA-256 or size mismatch: '+path.name)
            tmp.rename(path)
        print('Verified',path.name,flush=True)


if __name__ == '__main__':
    fetch('--offline' in sys.argv)

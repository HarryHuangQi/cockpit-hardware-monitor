"""SSH stdin only. No listener, no files, exit on EOF."""
import base64
import json
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor

lock = threading.Lock()


def run(seq, key, code):
    try:
        result = subprocess.run(
            ['/usr/bin/python3', '-I', '-B', '-', key.removesuffix('-native')]+(['--native'] if key.endswith('-native') else []),
            input=base64.b64decode(code), capture_output=True, timeout=55)
        out = json.loads(result.stdout)
    except Exception:
        out = {'failure': '采集失败或超时'}
    with lock:
        print(json.dumps([seq, out]), flush=True)


print('HWM-READY', flush=True)
with ThreadPoolExecutor(max_workers=5) as pool:
    for line in sys.stdin:
        seq, key, code = json.loads(line)
        if key in ('fast', 'state', 'inventory', 'ipmi', 'smart','fast-native','state-native'):
            pool.submit(run, seq, key, code)

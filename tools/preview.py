"""Only the local developer runs this process."""
import base64
import itertools
import json
import mimetypes
import os
import subprocess
import sys
import threading
import time
from concurrent.futures import Future
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from release import check_target, TARGET

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / 'src'
ADDRESS = ('127.0.0.1', 8787)
URL = 'http://%s:%d' % ADDRESS
locks = {key: threading.Lock() for key in ('fast', 'state', 'inventory', 'smart', 'ipmi', 'fast-native', 'state-native')}
write_lock = threading.Lock()
pending = {}
seq = itertools.count()
ready = threading.Event()
proc = None
interactive = '--login' in sys.argv
offline = '--offline' in sys.argv or not TARGET
active = threading.Event()
last_request = 0


def connect():
    global proc
    while True:
        if not interactive:
            active.wait()
            active.clear()
        args = ['ssh', '-T', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=8',
                '-o', 'ServerAliveInterval=20', '-o', 'ServerAliveCountMax=2',
                '-o', 'ClearAllForwardings=yes', '-o', 'ForwardAgent=no',
                '-o', 'BatchMode=' + ('no' if interactive else 'yes'),
                TARGET,
                """/usr/bin/python3 -I -B -u -c 'import sys,base64;exec(base64.b64decode(sys.stdin.readline()))'"""]
        proc = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        try:
            proc.stdin.write(base64.b64encode((ROOT/'tools/bridge.py').read_bytes()) + b'\n')
            proc.stdin.flush()
            for line in proc.stdout:
                if line.strip() == b'HWM-READY':
                    ready.set()
                    print('SSH connected.', flush=True)
                elif ready.is_set():
                    k, data = json.loads(line)
                    f = pending.get(k)
                    if f:
                        f.set_result(data)
        except (OSError, ValueError):
            pass
        finally:
            ready.clear()
            proc.stdin.close()
            proc.wait()
            for f in list(pending.values()):
                if not f.done():
                    f.set_result({'failure': 'SSH 已断开'})
        if interactive:
            print('SSH disconnected. Press Enter to retry.', flush=True)
            if not sys.stdin.readline():
                break
        else:
            active.clear()


def idle():
    while True:
        time.sleep(2)
        with write_lock:
            if ready.is_set() and not pending and time.monotonic()-last_request>16:
                ready.clear()
                proc.stdin.close()


def sample(key):
    global last_request
    if offline:
        return {'failure': '离线服务，请访问 /?demo'}
    last_request = time.monotonic()
    if not ready.is_set():
        active.set()
    if not ready.wait(5):
        return {'failure': 'SSH 未连接，请检查 OpenSSH 配置或使用 --login'}
    with locks[key]:
        k = next(seq)
        f = pending[k] = Future()
        try:
            code = base64.b64encode((SRC/'collector.py').read_bytes()).decode()
            with write_lock:
                proc.stdin.write((json.dumps([k, key, code])+'\n').encode())
                proc.stdin.flush()
            return f.result(timeout=60)
        finally:
            pending.pop(k, None)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.headers.get('Host') != URL[7:] or self.headers.get('Sec-Fetch-Site') == 'cross-site':
            return self.send_error(403)
        if offline and self.path=='/':
            self.send_response(302)
            self.send_header('Location','/?demo')
            self.end_headers()
            return
        name = self.path.split('?')[0].lstrip('/') or 'index.html'
        kind = 'application/json'
        if name == 'favicon.ico':
            return self.send_error(204)
        if name in ('app.js', 'appearance.js', 'i18n.js', 'model.js', 'styles.css', 'index.html', 'icons.js'):
            content = (SRC/name).read_bytes()
            if name == 'index.html':
                content = content.replace(b'../base1/cockpit.js', b'preview.js')
                content = content.replace(b'<script src="po.js"></script>', b'')
            kind = 'text/javascript' if name.endswith('.js') else mimetypes.guess_type(name)[0]
        elif name == 'preview.js':
            content = (ROOT/'tools/preview.js').read_bytes()
            kind = 'text/javascript'
        elif name.startswith('api/') and self.headers.get('X-HWM') == 'preview':
            key = name[4:]
            try:
                if key == 'demo':
                    content = (ROOT/'local/demo.json').read_bytes()
                elif key in locks:
                    content = json.dumps(sample(key)).encode()
                else:
                    return self.send_error(404)
            except Exception:
                return self.send_error(502)
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type', kind+'; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
        self.send_header('Content-Length', str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    subprocess.run([sys.executable,'-B',str(ROOT/'tools/demo.py')], check=True)
    server = ThreadingHTTPServer(ADDRESS, Handler)
    (ROOT/'local').mkdir(exist_ok=True)
    (ROOT/'local/preview.pid').write_text(str(os.getpid()))
    print(URL, URL+'/?demo', flush=True)
    if not offline:
        check_target()
        threading.Thread(target=connect, daemon=True).start()
        if not interactive:
            threading.Thread(target=idle, daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if proc:
            proc.stdin.close()
        server.server_close()

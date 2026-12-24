"""Runs only via the operator's one-time sudo installation on stdin."""
import hashlib
import os
from pathlib import Path
import sys
import tempfile


base=Path('/usr/local/libexec/hardware-monitor')
target=base/'health.py'
signature=b'"""Read-only HWM health interface, installed outside Cockpit user packages."""'
if os.geteuid()!=0:
    raise SystemExit('Need root')
for path in [Path('/usr'),Path('/usr/local'),base.parent,base,target]:
    if path.is_symlink():
        raise SystemExit('Refusing symlink')
    if path.exists() and (path.stat().st_uid!=0 or path.stat().st_mode & 0o022):
        raise SystemExit('Refusing unsafe ownership or permissions')
if target.exists() and (not target.is_file() or not target.read_bytes().startswith(signature)):
    raise SystemExit('Unknown existing helper')
if sys.argv[1]=='remove':
    if target.exists():
        target.unlink()
        if not any(base.iterdir()):
            base.rmdir()
    print('Removed HWM health helper')
elif sys.argv[1]=='install':
    data=sys.stdin.buffer.read(60000)
    if not data.startswith(signature) or hashlib.sha256(data).hexdigest()!=sys.argv[2]:
        raise SystemExit('Helper integrity failure')
    compile(data,'health.py','exec')
    base.mkdir(mode=0o755,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=base,delete=False) as f:
        f.write(data)
        os.fchmod(f.fileno(),0o644)
    os.replace(f.name,target)
    print('Installed',target,sys.argv[2])

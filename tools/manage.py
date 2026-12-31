"""User-package lifecycle. Sent to the system interpreter on stdin only."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

NAME = 'hardware-monitor'
LEGACY = {'app.js','model.js','icons.js','index.html','manifest.json','styles.css','collector.py','journal.py','LICENSE'}
BILINGUAL = LEGACY | {'i18n.js','po.zh.js','po.manifest.zh.js'}
FILES = BILINGUAL | {'appearance.js'}
SUMS = 'SHA256SUMS'


def require(check, msg):
    if not check:
        raise ValueError(msg)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def manifest(path, files=FILES):
    return ''.join(f'{digest(path/name)}  {name}\n' for name in sorted(files))


def verify(path, expected=None):
    require(not path.is_symlink() and path.is_dir(),'Unsafe package folder')
    items = list(path.iterdir())
    names = {p.name for p in items}
    # Only accept exact pre-localization file sets during upgrade or rollback.
    files = FILES
    if not expected and 'appearance.js' not in names:
        files = BILINGUAL
    if not expected and 'i18n.js' not in names and 'appearance.js' not in names:
        files = LEGACY if 'LICENSE' in names else LEGACY - {'LICENSE'}
    require(names == files | {SUMS},'Unknown or missing files, refusing to replace')
    require(all(not p.is_symlink() and p.is_file() and p.stat().st_nlink==1 for p in items),'Unsafe entry')
    require((path/SUMS).read_bytes() == manifest(path,files).encode(),'Checksum failure')
    if expected:
        require(digest(path/SUMS)==expected,'Unexpected release')
    data = json.loads((path/'manifest.json').read_bytes())
    label = 'Hardware Monitor' if files in (FILES,BILINGUAL) else '硬件监控'
    require(data['menu']['index']['label']==label,'Unknown package')
    compile((path/'collector.py').read_bytes(),'collector.py','exec')
    compile((path/'journal.py').read_bytes(),'journal.py','exec')


def locations(home):
    share = home/'.local/share'
    parent, archive = share/'cockpit', share/'hardware-monitor-backups'
    for p in (home,home/'.local',share,parent,archive,parent/NAME):
        require(not p.is_symlink() and (not p.exists() or p.is_dir()),'Unsafe path '+str(p))
    target = parent/NAME
    if target.exists():
        verify(target)
    return parent, target, archive


def preflight():
    require(os.getuid()!=0,'Run under your Cockpit user, not root')
    home = Path.home()
    parent,target,_ = locations(home)
    require(sys.version_info>=(3,10),'Python 3.10+ required')
    version = subprocess.check_output(['/usr/bin/cockpit-bridge','--version'],timeout=5,text=True)
    require(int(re.search(r'Version:\s*(\d+)', version)[1])>=360,'Cockpit 360+ required')
    for system in ['/usr/share/cockpit','/usr/local/share/cockpit']:
        require(not os.path.lexists(Path(system)/NAME),'Conflicting system package')
    root = next(p for p in (parent,*parent.parents) if p.exists())
    free = shutil.disk_usage(root).free
    require(free>2**21 and os.access(root,os.W_OK),'Disk space or write permissions insufficient')
    print('Python',sys.version.split()[0],version.splitlines()[0], 'Free',free,'Target',target,
          'verified' if target.exists() else 'absent')
    return home


def change(home,action,stage='',expected=''):
    parent,target,archive = locations(home)
    if action in ('prepare','install'):
        require(re.fullmatch(r'\.hwm-[0-9a-f]{32}',stage),'Invalid stage')
        incoming = parent/stage
        if action=='prepare':
            parent.mkdir(parents=True,exist_ok=True)
            incoming.mkdir(mode=0o700)
            return
        require(re.fullmatch('[0-9a-f]{64}',expected),'Missing release hash')
        verify(incoming,expected)
    elif action=='rollback':
        candidates = sorted(p for p in archive.glob('backup-*') if re.fullmatch(r'backup-\d+',p.name))
        require(candidates,'No previous version')
        incoming = candidates[-1]
        verify(incoming)
    elif action=='uninstall':
        require(target.exists(),'Package not installed')
        incoming = None
    else:
        raise ValueError('Invalid action')
    archive.mkdir(mode=0o700,exist_ok=True)
    backup = archive/('backup-'+str(time.time_ns()))
    if target.exists():
        require(not os.path.lexists(backup),'Backup collision')
        target.rename(backup)
        print('Backup:',backup)
    if incoming:
        try:
            require(not os.path.lexists(target),'Target changed')
            incoming.rename(target)
        except Exception:
            if backup.exists() and not os.path.lexists(target):
                backup.rename(target)
            raise
    print(action,'OK')


if __name__=='__main__':
    os.umask(0o077)
    home = preflight()
    if sys.argv[1]!='preflight':
        change(home,*sys.argv[1:])

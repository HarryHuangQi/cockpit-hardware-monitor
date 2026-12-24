"""Append one HWM sample, under the login account, on the designated SSD only."""
import re
import json
import os
from pathlib import Path
import stat
import sys
import time

SUBDIR = 'hardware-monitor-logs'
MAX_BYTES = 500_000_000
KEEP = 10
MAX_RECORD = 4_194_304
GROUPS = ('fast', 'state', 'inventory', 'ipmi', 'smart', 'hba')


def filename(index):
    return 'monitor.jsonl' if not index else f'monitor.{index}.jsonl'


def settings():
    path = Path.home()/'.config/hardware-monitor/config.json'
    raw = json.loads(path.read_text(encoding='utf8'))
    config = raw.get('logging') if isinstance(raw,dict) else None
    if not isinstance(config,dict):
        raise ValueError('disabled')
    mount, uuid = config.get('mount'), config.get('uuid')
    if (not isinstance(mount,str) or not re.fullmatch(r'/[A-Za-z0-9_./-]+',mount)
            or mount=='/' or str(Path(mount).resolve())!=mount):
        raise ValueError('mount')
    if not isinstance(uuid,str) or not re.fullmatch(r'[a-fA-F0-9-]{8,64}',uuid):
        raise ValueError('uuid')
    return mount, uuid


def verified_mount(fd, mount, uuid):
    device = os.fstat(fd).st_dev
    if device == os.stat('/').st_dev:
        return False
    mount_id = f'{os.major(device)}:{os.minor(device)}'
    with open('/proc/self/mountinfo', encoding='utf8') as info:
        if not any(line.split()[2:5] == [mount_id, '/', mount] for line in info):
            return False
    disk = (Path('/dev/disk/by-uuid')/uuid).stat()
    return stat.S_ISBLK(disk.st_mode) and disk.st_rdev == device


def logdir():
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    mount_path, uuid = settings()
    mount = os.open(mount_path, flags)
    try:
        if not verified_mount(mount, mount_path, uuid):
            raise ValueError('volume')
        fd = os.open(SUBDIR, flags, dir_fd=mount)
        info = os.fstat(fd)
        if (info.st_dev != os.fstat(mount).st_dev or info.st_uid != os.getuid()
                or info.st_mode & 0o077):
            os.close(fd)
            raise ValueError('directory')
        return fd
    finally:
        os.close(mount)


def encode(raw):
    if not raw or len(raw) > MAX_RECORD:
        raise ValueError('size')
    data = json.loads(raw)
    if not isinstance(data, dict) or data.get('group') not in GROUPS:
        raise ValueError('group')
    if set(data) - {'group','sample','rates','alerts','events','error','elapsed_ms'}:
        raise ValueError('fields')
    sample = data.get('sample')
    if sample is not None:
        if not isinstance(sample,dict) or sample.get('source')!='system' or sample.get('group')!=data['group']:
            raise ValueError('source')
    elif not data.get('error'):
        raise ValueError('empty')
    record = {'logged_unix_ms':time.time_ns()//1_000_000, **data}
    return json.dumps(record, ensure_ascii=False, allow_nan=False, separators=(',',':')).encode('utf8') + b'\n'


def rotate(sizes, length, move):
    if length > MAX_BYTES:
        raise ValueError('size')
    if sizes.get(0,0) + length <= MAX_BYTES:
        return False
    for index in range(KEEP-2,-1,-1):
        if index in sizes:
            move(filename(index),filename(index+1))
    return True


def append(fd, line):
    import fcntl
    fcntl.flock(fd, fcntl.LOCK_EX)
    sizes = {}
    for i in range(KEEP):
        try:
            st = os.stat(filename(i), dir_fd=fd, follow_symlinks=False)
        except FileNotFoundError:
            continue
        if (not stat.S_ISREG(st.st_mode) or st.st_nlink!=1 or st.st_uid!=os.getuid()
                or st.st_mode & 0o077 or st.st_dev!=os.fstat(fd).st_dev):
            raise ValueError('unsafe file')
        sizes[i] = st.st_size
    rolled = rotate(sizes, len(line), lambda a,b: os.replace(a,b,src_dir_fd=fd,dst_dir_fd=fd))
    flags = os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK
    out = os.open(filename(0), flags, 0o600, dir_fd=fd)
    try:
        st = os.fstat(out)
        if (not stat.S_ISREG(st.st_mode) or st.st_nlink!=1 or st.st_uid!=os.getuid()
                or st.st_mode & 0o077 or st.st_dev!=os.fstat(fd).st_dev or st.st_size+len(line)>MAX_BYTES):
            raise ValueError('unsafe file')
        if os.write(out,line)!=len(line):
            os.ftruncate(out,st.st_size)
            raise OSError('incomplete')
        return dict(size=st.st_size+len(line),files=1+sum(i<KEEP-1 if rolled else i>0 for i in sizes))
    finally:
        os.close(out)


def main():
    if len(sys.argv)!=1 or os.geteuid()==0:
        raise SystemExit(2)
    try:
        line = encode(sys.stdin.buffer.read(MAX_RECORD+1))
        fd = logdir()
        try:
            print(json.dumps(append(fd,line)))
        finally:
            os.close(fd)
    except (ValueError,OSError,RecursionError):
        print(json.dumps({'failed':True}))


if __name__=='__main__':
    main()

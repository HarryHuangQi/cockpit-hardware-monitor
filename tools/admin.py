"""Build or install the standalone, root-owned read-only sensor module."""
import ast
import base64
import getpass
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT/'dist/health.py'
NAMES = {'issue','read','num','listing','run','ipmi','parse_ipmi','smart','parse_smart','pci','hba','storcli','controller_arrays','controller_tool','controller_pci'}


def build():
    source = (ROOT/'src/collector.py').read_text(encoding='utf8')
    tree = ast.parse(source)
    pieces = [ast.get_source_segment(source,n) for n in tree.body
              if isinstance(n,(ast.Import,ast.ImportFrom)) or isinstance(n,ast.FunctionDef) and n.name in NAMES]
    body = '''"""Read-only HWM health interface, installed outside Cockpit user packages."""
''' + '\n\n'.join(pieces) + '''
SYS = Path('/sys/class')
errors = []
VERIFIED_SAT = frozenset([])
GROUPS = {'ipmi':ipmi,'smart':smart,'hba':hba}
''' + source[source.index("if __name__ == '__main__':"):]
    body = body.replace("source='system'", "source='system', privileged=os.geteuid()==0")
    ast.parse(body,feature_version=(3,10))
    OUTPUT.write_bytes(body.encode('utf8'))
    OUTPUT.with_suffix('.sha256').write_bytes((hashlib.sha256(body.encode()).hexdigest()+'\n').encode())


def payload():
    data = OUTPUT.read_bytes()
    if hashlib.sha256(data).hexdigest()!=OUTPUT.with_suffix('.sha256').read_text().strip():
        raise ValueError('Unexpected helper hash')
    approved = ROOT/'local/verified-sat.json'
    if approved.exists():
        pairs = json.loads(approved.read_text(encoding='utf-8-sig'))
        for wwn,pci in pairs:
            if not re.fullmatch(r'naa\.[0-9a-f]{16}',wwn) or not re.fullmatch(r'[\da-f]{4}:[\da-f]{2}:[\da-f]{2}\.\d',pci):
                raise ValueError('Invalid device profile')
        data = data.replace(b'frozenset([])',('frozenset('+repr([tuple(p) for p in pairs])+')').encode())
    return data


def main(action):
    from release import check_target, OPTIONS, TARGET
    check_target()
    body = payload() if action=='install' else b''
    admin = (ROOT/'tools/admin_setup.py').read_bytes()
    code = base64.b64encode(admin).decode('ascii')
    digest = hashlib.sha256(body).hexdigest()
    command = f"""sudo -k -S -p '' /usr/bin/python3 -I -B -c 'import base64;exec(base64.b64decode("{code}"))' {action} {digest}"""
    password = getpass.getpass('sudo: ') if sys.stdin.isatty() else sys.stdin.readline().rstrip('\r\n')
    subprocess.run(['ssh','-T',*OPTIONS,'-o','BatchMode=yes',TARGET,command],
                   input=password.encode()+b'\n'+body,check=True)


if __name__=='__main__':
    if sys.argv[1:] not in (['install'],['remove']):
        raise SystemExit('admin.py install | remove')
    from release import check_target
    check_target()
    if input(sys.argv[1]+' root-owned helper. Type YES to confirm: ')!='YES':
        sys.exit('Cancelled')
    main(sys.argv[1])

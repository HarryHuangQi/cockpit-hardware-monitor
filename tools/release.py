"""Portable build + controlled OpenSSH delivery, no credentials stored."""
import argparse
import os
import re
import ast
from pathlib import Path
import secrets
import subprocess
import sys
import zipfile
import manage as m

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT/'dist'
PKG = DIST/m.NAME
ZIP = DIST/'cockpit-hardware-monitor-install.zip'
OPTIONS = ['-o','ClearAllForwardings=yes','-o','ForwardAgent=no','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=8']


def build():
    PKG.mkdir(parents=True,exist_ok=True)
    m.require(not PKG.is_symlink() and not DIST.is_symlink(),'Unsafe build path')
    for name in sorted(m.FILES):
        dest = PKG/name
        m.require(not dest.is_symlink(),'Unsafe output')
        source = ROOT/name if name=='LICENSE' else ROOT/'src'/name
        data = source.read_text(encoding='utf-8-sig')
        dest.write_bytes(data.encode('utf-8'))
        if name.endswith('.js'):
            subprocess.run(['node','--check',str(dest)],check=True)
        if name.endswith('.py'):
            ast.parse(data,feature_version=(3,10))
    (PKG/m.SUMS).write_bytes(m.manifest(PKG).encode())
    m.verify(PKG)
    import admin
    admin.build()
    paths = ['dist/'+m.NAME+'/'+p.name for p in sorted(PKG.iterdir())]
    paths.extend(['tools/manage.py','tools/release.py','tools/admin.py','tools/admin_setup.py',
                  'dist/health.py','dist/health.sha256','LICENSE','INSTALL.md','Deploy.cmd','Uninstall.cmd',
                  'Rollback.cmd','Preflight.cmd'])
    with zipfile.ZipFile(ZIP,'w',zipfile.ZIP_DEFLATED) as z:
        for rel in paths:
            p = ROOT/rel
            m.require(p.is_file() and p.resolve()==p,'Unexpected release path')
            data = p.read_bytes().replace(b'\r\n',b'\n')
            if rel.endswith('.cmd'):
                data = data.replace(b'\n',b'\r\n')
            entry = zipfile.ZipInfo(rel)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            z.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED)
    (DIST/'cockpit-hardware-monitor-install.zip.sha256').write_bytes((m.digest(ZIP)+'  '+ZIP.name+'\n').encode())
    print('Built', ZIP, m.digest(ZIP))


TARGET = os.environ.get('MONITOR_SSH','')


def check_target():
    m.require(re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9._-]*', TARGET),
              'Set MONITOR_SSH to a host alias from your OpenSSH config')
    cfg = subprocess.check_output(['ssh','-G',TARGET],text=True)
    fields = dict(line.split(' ',1) for line in cfg.splitlines() if line.startswith(('hostname ','user ','port ')))
    m.require(fields.get('user') and fields['user']!='root','Use a non-root SSH account')
    print('Target:',fields['user']+'@'+fields['hostname'], 'port', fields['port'], flush=True)


def remote(*args):
    subprocess.run(['ssh','-T',*OPTIONS,TARGET,'/usr/bin/python3','-I','-B','-',*args],
                   input=(ROOT/'tools/manage.py').read_bytes(),check=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action',choices=('build','preflight','install','uninstall','rollback'))
    parser.add_argument('--with-health',action='store_true',help='Install root-owned sensors with sudo')
    args = parser.parse_args()
    if args.with_health and args.action!='install':
        parser.error('--with-health requires install')
    if args.action=='build':
        return build()
    check_target()
    remote('preflight')
    if args.action=='preflight':
        return
    if args.action=='install':
        m.verify(PKG)
        if args.with_health:
            print('Includes root-owned health helper (sudo)')
            if not (ROOT/'local/verified-sat.json').is_file():
                print('No private SAT profile. Backplane SMART queries will be skipped.')
    if input(args.action+' for '+TARGET+'. Type YES to confirm: ')!='YES':
        sys.exit('Cancelled before changes')
    if args.action=='install':
        if args.with_health:
            import admin
            admin.main('install')
        stage='.hwm-'+secrets.token_hex(16)
        sha=m.digest(PKG/m.SUMS)
        remote('prepare',stage)
        print('SCP stage:',stage,flush=True)
        subprocess.run(['scp',*OPTIONS,*sorted(p.name for p in PKG.iterdir()),
                        TARGET+':.local/share/cockpit/'+stage+'/'],cwd=PKG,check=True)
        remote('install',stage,sha)
    else:
        remote(args.action)


if __name__=='__main__':
    main()

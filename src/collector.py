"""HWM read-only Cockpit sampler. One group per unprivileged process."""
import csv
import json
import math
import os
from pathlib import Path
import re
import selectors
import socket
import subprocess
import sys
import time

SYS = Path('/sys/class')
errors = []
VERIFIED_SAT = frozenset()
COUNTS = ('invalid_dword_count', 'loss_of_dword_sync_count',
          'phy_reset_problem_count', 'running_disparity_error_count')


def issue(component, kind, message):
    errors.append(dict(component=component, kind=kind, message=message))


def read(path, default=None):
    try:
        return Path(path).read_text(errors='replace').strip()
    except OSError:
        return default


def num(value):
    try:
        v = float(value)
        return int(v) if v.is_integer() else v if math.isfinite(v) else None
    except (TypeError, ValueError):
        return None


def listing(path):
    try:
        return sorted(path.iterdir())
    except OSError:
        return []


def controller_tool():
    for exe in ('/opt/MegaRAID/storcli/storcli64','/opt/MegaRAID/perccli/perccli64',
                '/opt/MegaRAID/perccli/perccli','/usr/sbin/storcli64','/usr/sbin/perccli64'):
        if Path(exe).is_file():
            return Path(exe)
    return None


def run(cmd, *args, timeout=4, allow_status=False):
    cwd = None
    if cmd == 'storcli64':
        exe = controller_tool()
        if exe is None:
            issue(cmd, 'missing', '未安装控制器工具')
            return '', -1
        cwd = exe.parent
        try:
            for component in (*reversed(exe.parents), exe):
                st = component.lstat()
                if st.st_uid or st.st_mode & 0o022 or component.is_symlink():
                    raise OSError
            if not exe.is_file() or not os.access(exe, os.X_OK):
                raise OSError
        except OSError:
            issue(cmd, 'permission', '程序不存在或路径权限异常')
            return '', -1
    else:
        exe = next((p for p in ('/usr/bin/'+cmd, '/usr/sbin/'+cmd, '/bin/'+cmd)
                    if os.access(p, os.X_OK)), None)
    if not exe:
        if cmd=='nvidia-smi':
            return '', -1
        issue(cmd, 'missing', '工具未安装')
        return '', -1
    end = time.monotonic()+timeout
    try:
        with subprocess.Popen([exe, *args], cwd=cwd, env={'LC_ALL': 'C', 'PATH': '/usr/bin:/usr/sbin'},
                              stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL) as proc, selectors.DefaultSelector() as sel:
            try:
                sel.register(proc.stdout, selectors.EVENT_READ)
                buf = bytearray()
                while True:
                    if not sel.select(max(0, end-time.monotonic())):
                        raise TimeoutError
                    data = os.read(proc.stdout.fileno(), 65536)
                    if not data:
                        break
                    buf.extend(data)
                    if len(buf) > 2048*1024:
                        issue(cmd, 'overflow', '输出超过限制')
                        return '', -1
                rc = proc.wait(max(0, end-time.monotonic()))
                if rc and not allow_status:
                    issue(cmd, 'command', '命令退出码 '+str(rc))
                    return '', rc
                return buf.decode(errors='replace'), rc
            finally:
                if proc.poll() is None:
                    proc.kill()
    except (TimeoutError, subprocess.TimeoutExpired):
        issue(cmd, 'timeout', '采集超时')
    except OSError:
        issue(cmd, 'permission', '无法运行工具')
    return '', -1


def storcli(*fields):
    raw, rc = run('storcli64', '/call', 'show', *fields, 'J', 'nolog', timeout=8)
    if rc:
        return {}
    result = {}
    for entry in json.loads(raw)['Controllers']:
        status = entry['Command Status']
        key = status.get('Controller')
        if status.get('Status') == 'Success' and isinstance(key, int):
            result[key] = entry['Response Data']
    return result


def controller_pci(card):
    try:
        domain,bus,device,fn = (int(card[k]) for k in
            ('Domain ID','Bus Number','Device Number','Function Number'))
    except (KeyError,TypeError,ValueError):
        parts = re.fullmatch(r'([\da-f]{1,4}):([\da-f]{2}):([\da-f]{2})[:.]([0-7]|0[0-7])',
                             str(card.get('PCI Address','')).strip().lower())
        if not parts:
            return None
        domain,bus,device,fn = (int(x,16) for x in parts.groups())
    if 0<=domain<65536 and 0<=bus<256 and 0<=device<32 and 0<=fn<8:
        return f'{domain:04x}:{bus:02x}:{device:02x}.{fn}'


def controller_arrays(card):
    volumes, disks = [], []
    for v in card.get('VD LIST') or []:
        if not isinstance(v,dict):
            continue
        pair = re.fullmatch(r'(\d+)/(\d+)',str(v.get('DG/VD','')).strip())
        if pair:
            volumes.append(dict(group=int(pair[1]),id=int(pair[2]),level=v.get('TYPE'),
                                state=v.get('State'),size=v.get('Size'),name=v.get('Name')))
    for p in card.get('PD LIST') or []:
        if not isinstance(p,dict):
            continue
        pair = re.fullmatch(r'(\d+|-):(\d+)',str(p.get('EID:Slt','')).strip())
        group = str(p.get('DG','')).strip()
        disks.append(dict(enclosure=pair[1] if pair else None,slot=int(pair[2]) if pair else None,
                          id=p.get('DID'),group=int(group) if group.isdecimal() else None,
                          state=p.get('State'),size=p.get('Size'),model=p.get('Model'),bus=p.get('Intf')))
    return dict(volumes=volumes,disks=disks)


def hba():
    cards = storcli()
    temperatures, controllers = {}, {}
    for key, card in cards.items():
        addr = controller_pci(card)
        if not addr or addr in controllers:
            continue
        driver = card.get('Driver Name') or (Path('/sys/bus/pci/devices')/addr/'driver').resolve().name
        if driver not in ('megaraid_sas','mpt3sas','mpi3mr','mpt2sas'):
            continue
        arrays = controller_arrays(card)
        if driver=='megaraid_sas' or arrays['volumes']:
            controllers[addr] = dict(index=key,model=card.get('Product Name'),**arrays)
    try:
        readings = storcli('temperature') if cards else {}
        for key,card in cards.items():
            addr = controller_pci(card)
            if not addr:
                continue
            for prop in readings.get(key, {}).get('Controller Properties', []):
                if prop.get('Ctrl_Prop') == 'ROC temperature(Degree Celsius)':
                    value = num(prop.get('Value'))
                    if value is not None and -40 <= value <= 150:
                        temperatures[addr] = value
    except (ValueError, KeyError, TypeError, AttributeError):
        issue('ROC','missing','温度数据不可用')
    if not temperatures and not controllers and not errors:
        issue('RAID','missing','未读取到控制器数据')
    return dict(temperatures=temperatures,controllers=controllers)


def parse_ipmi(raw):
    rows = []
    for line in raw.splitlines():
        fields = [x.strip() for x in line.split('|')]
        if len(fields) < 10:
            continue
        name, value, unit, status = fields[:4]
        discrete = unit.lower() == 'discrete'
        rows.append(dict(name=name, value=value if discrete and value.startswith('0x') else num(value),
                         unit=unit, status=status, limits=list(map(num, fields[4:10]))))
    return rows


def ipmi():
    if not any(os.access(p, os.R_OK | os.W_OK) for p in ('/dev/ipmi0', '/dev/ipmi/0', '/dev/ipmidev/0')):
        issue('IPMI', 'permission', '无本机 IPMI 访问权限或无设备')
        return {}
    raw, rc = run('ipmitool', '-I', 'open', 'sensor', 'list', timeout=35)
    rows = parse_ipmi(raw)
    if not rows and not rc:
        issue('IPMI', 'empty', '未返回传感器')
    return dict(sensors=rows) if rows else {}


NATIVE_ONLY = False


def nvidia(processes=False):
    if NATIVE_ONLY:
        return []
    fields = ('gpu_uuid,pid,process_name,used_gpu_memory' if processes else
              'uuid,name,pci.bus_id,driver_version,temperature.gpu,utilization.gpu,'
              'memory.used,memory.total,power.draw,power.limit,pstate,fan.speed,ecc.errors.uncorrected.volatile.total')
    query = '--query-compute-apps=' if processes else '--query-gpu='
    def fetch(names):
        return run('nvidia-smi', query+names, '--format=csv,noheader,nounits', timeout=2)
    raw, rc = fetch(fields)
    if not processes and rc > 0:
        raw, rc = fetch(fields.rsplit(',', 2)[0])
    if rc:
        return None
    result = []
    for row in csv.reader(raw.splitlines(), skipinitialspace=True):
        if processes:
            if len(row) >= 4:
                result.append(dict(uuid=row[0], pid=num(row[1]), name=os.path.basename(','.join(row[2:-1])),
                                   used=num(row[-1])))
        elif len(row) >= 11:
            row += [None, None]
            result.append(dict(uuid=row[0], name=row[1], pci=row[2], driver=row[3], temp=num(row[4]),
                               util=num(row[5]), used=num(row[6]), total=num(row[7]), power=num(row[8]),
                               limit=num(row[9]), pstate=row[10], fan=num(row[11]), ecc=num(row[12])))
    return result


def fast():
    cpu, disks, nets = {}, {}, {}
    for line in read('/proc/stat', '').splitlines():
        a = line.split()
        if a and a[0].startswith('cpu'):
            cpu[a[0]] = list(map(int, a[1:9]))
    mem = {k: int(v) for k, v in re.findall(r'^(\w+):\s+(\d+)', read('/proc/meminfo', ''), re.M)}
    for line in read('/proc/diskstats', '').splitlines():
        a = line.split()
        if len(a) >= 14 and re.fullmatch(r'(sd[a-z]+|nvme\d+n\d+|md\d+|vd[a-z]+|hd[a-z]+)', a[2]):
            disks[a[2]] = [int(a[i]) for i in (3, 5, 6, 7, 9, 10, 12)]
    for line in read('/proc/net/dev', '').splitlines()[2:]:
        name, _, rest = line.partition(':')
        a = rest.split()
        if len(a) >= 12:
            nets[name.strip()] = [int(a[i]) for i in (0, 8, 2, 10, 3, 11)]
    if 'cpu' not in cpu or 'MemAvailable' not in mem:
        issue('proc', 'read', '系统统计不完整')
    return dict(cpu=cpu, mem={k: mem.get(k) for k in ('MemTotal','MemAvailable','SwapTotal','SwapFree','Cached')},
                load=list(map(num, read('/proc/loadavg', '').split()[:3])),
                disks=disks, nets=nets, gpu=nvidia())


def pci(path):
    matches = re.findall(r'(?:^|/)([\da-f]{4}:[\da-f]{2}:[\da-f]{2}\.\d)(?=/|$)',str(path.resolve()))
    return matches[-1] if matches else None


def pcie(addr):
    if not addr:
        return {}
    base = Path('/sys/bus/pci/devices') / addr
    return {key: read(base/key) for key in ('current_link_width','current_link_speed','max_link_speed','max_link_width','vendor','device')}


def mounts(rows):
    known = {r['maj:min']: r for r in rows}
    groups = {}
    for line in read('/proc/self/mountinfo', '').splitlines():
        parts = line.split()
        dev = parts[2]
        if dev not in known:
            continue
        disk = known[dev]
        path = re.sub(r'\\([0-7]{3})', lambda m: chr(int(m[1],8)), parts[4])
        key = (dev, disk.get('uuid'))
        if key not in groups:
            groups[key] = dict(name=disk['name'], uuid=key[1], fs=parts[parts.index('-')+1], paths=[])
        group = groups[key]
        group['paths'].append(dict(path=path, ro='ro' in parts[5].split(',')))
        if 'size' not in group:
            try:
                stat = os.statvfs(path)
                group.update(size=stat.f_blocks*stat.f_frsize, used=(stat.f_blocks-stat.f_bfree)*stat.f_frsize,
                             free=stat.f_bavail*stat.f_frsize)
            except OSError:
                issue(disk['name'], 'permission', '无法读取文件系统容量')
    return list(groups.values())


def sata_link(path):
    port = next((p for p in path.resolve().parents if re.fullmatch(r'ata\d+', p.name)), None)
    if port:
        links = [p for p in listing(SYS/'ata_link') if port in p.resolve().parents]
        if len(links)==1:
            rate = read(links[0]/'sata_spd', '')
            if re.fullmatch(r'\d+(\.\d+)? Gbps', rate):
                return rate.replace('Gbps','Gb/s')


def inventory():
    dmi = SYS/'dmi/id'
    cpus = []
    for p in sorted((Path('/sys/devices/system/cpu')).glob('cpu[0-9]*')):
        nodes = list(p.glob('node[0-9]*'))
        cpus.append(dict(id=int(p.name[3:]), socket=num(read(p/'topology/physical_package_id')),
                         core=num(read(p/'topology/core_id')), node=num(nodes[0].name[4:]) if nodes else None))
    raw, rc = run('lsblk','-bJ','-l','-e','7','-o','NAME,TYPE,PKNAME,MAJ:MIN,MODEL,SERIAL,WWN,SIZE,TRAN,FSTYPE,UUID')
    rows = json.loads(raw)['blockdevices'] if not rc else []
    drives = []
    for r in rows:
        if r['type'] != 'disk':
            continue
        p = SYS/'block'/r['name']/'device'
        r.update(pci=pci(p), path=str(p.resolve()), sas=read(p/'sas_address'),
                 seq=read(p.parent/'diskseq'), sata=sata_link(p), raidLevel=read(p/'raid_level'))
        drives.append(r)
    hbas = []
    for p in listing(SYS/'scsi_host'):
        addr = pci(p)
        if not addr or any(h['pci']==addr for h in hbas):
            continue
        pci_dir = Path('/sys/bus/pci/devices')/addr
        driver = (pci_dir/'driver').resolve().name if (pci_dir/'driver').exists() else read(p/'proc_name','')
        raid = read(pci_dir/'class','').startswith('0x0104') or driver in (
            'megaraid_sas','hpsa','smartpqi','aacraid','arcmsr','3w-sas','3w-9xxx','ips')
        if raid or 'sas' in driver or driver.startswith(('mpt','mpi3')):
            hbas.append(dict(host=p.name,pci=addr,driver=driver,raid=raid,
                             fw=read(p/'version_fw') or read(p/'firmware_revision'),
                             board=read(p/'board_name') or read(p/'model_name'),link=pcie(addr)))
    expanders = [dict(name=p.name, addr=read(SYS/'sas_device'/p.name/'sas_address'), vendor=read(p/'vendor_id'), rev=read(p/'product_rev'),
                      model=read(p/'product_id'), pci=pci(p)) for p in listing(SYS/'sas_expander')]
    model = re.search(r'model name\s*:\s*(.+)',read('/proc/cpuinfo',''))
    return dict(host=socket.gethostname(),
                helper=Path('/usr/local/libexec/hardware-monitor/health.py').is_file(),
                storcli=bool(controller_tool()),
                model=read(dmi/'product_name'), board=read(dmi/'board_name'),
                maker=read(dmi/'sys_vendor'), kernel=os.uname().release,
                cpuName=model[1] if model else None, cpus=cpus, hbas=hbas, expanders=expanders,
                drives=drives, partitions=[r for r in rows if r['type']=='part'], mounts=mounts(rows),
                tools={t:any(os.access(d+t,os.X_OK) for d in ('/usr/bin/','/usr/sbin/'))
                       for t in ('nvidia-smi','ipmitool','smartctl','lsblk')})


def raid():
    mdstat = read('/proc/mdstat','')
    arrays = []
    for p in sorted(Path('/sys/block').glob('md*/md')):
        name = p.parent.name
        match = re.search('^'+re.escape(name)+r'\s*:.*\n\s+.*?(\[[U_]+\])',mdstat,re.M)
        members = []
        for d in sorted(p.glob('dev-*')):
            block = (d/'block').resolve()
            drive = block.parent if (block/'partition').exists() else block
            members.append(dict(name=d.name[4:], role=read(d/'slot'), state=read(d/'state'),
                                disk=drive.name if (drive/'diskseq').exists() else None,
                                seq=read(drive/'diskseq'),errors=num(read(d/'errors'))))
        arrays.append(dict(name=name, level=read(p/'level'), uuid=read(p/'uuid'), state=read(p/'array_state'),
                           degraded=num(read(p/'degraded')), action=read(p/'sync_action'),
                           progress=read(p/'sync_completed'), ro=num(read(p.parent/'ro')),
                           metadata=read(p/'metadata_version'), size=num(read(p.parent/'size')),
                           flags=match[1] if match else None, members=members))
    return arrays


def sas():
    slots, phys = [], []
    for e in listing(SYS/'enclosure'):
        for p in listing(e):
            if p.is_symlink() or not (p/'slot').is_file():
                continue
            kind = read(p/'type','').strip().lower()
            if kind and kind not in ('device','array device','device slot','array device slot'):
                continue
            n = num(read(p/'slot'))
            status = read(p/'status')
            blocks = [d.name for d in listing(p/'device/block')]
            attached = p.joinpath('device').exists()
            if n is None or not status:
                issue(p.name,'read','槽位状态读取失败')
            slots.append(dict(box=e.name, id=n, element=p.name, status=status, disk=next(iter(blocks),None),
                              path=str((p/'device').resolve()) if attached else None,
                              sas=read(p/'device/sas_address'), seq=read(SYS/'block'/blocks[0]/'diskseq') if blocks else None))
    for p in listing(SYS/'sas_phy'):
        parent = (p/'device').resolve().parent
        # Only follow an explicit port->end_device relation. PHY numbers are not slot numbers.
        links = []
        for port in (p/'device').glob('port*'):
            for end in port.glob('end_device-*'):
                links.append(str(end.resolve()))
        phys.append(dict(name=p.name, addr=read(p/'sas_address'), id=read(p/'phy_identifier'),
                         pci=pci(p), parent=parent.name, links=links, rate=read(p/'negotiated_linkrate'),
                         counts=[num(read(p/k)) for k in COUNTS]))
    return slots, phys


def state():
    sensors, nets = [], []
    for p in listing(SYS/'hwmon'):
        if not (p/'name').exists() and (p/'device/name').exists():
            p = p/'device'
        chip = read(p/'name')
        package = read(p/'temp1_label') if chip=='coretemp' else None
        for f in sorted(p.glob('*_input')) + sorted(p.glob('power*_average')):
            key = f.name.split('_')[0]
            kind = key.rstrip('0123456789')
            unit, scale = {'temp':('°C',1000),'power':('W',1000000),'fan':('RPM',1),'in':('V',1000)}.get(kind,(None,None))
            if not unit:
                continue
            val = num(read(f))
            crit = num(read(p/(key+'_crit')))
            sensors.append(dict(chip=chip, pci=pci(p), channel=key, package=package, name=read(p/(key+'_label'),key), unit=unit,
                                value=val/scale if val is not None else None,
                                crit=crit/scale if crit is not None else None))
    for p in listing(SYS/'net'):
        speed = num(read(p/'speed'))
        nets.append(dict(name=p.name, physical=(p/'device').exists(), pci=pci(p),
                         status=read(p/'operstate'), speed=speed if speed and speed>0 else None,
                         index=read(p/'ifindex'), driver=(p/'device/driver').resolve().name if (p/'device/driver').exists() else None))
    slots, phys = sas()
    return dict(hw=sensors, interfaces=nets, slots=slots, phys=phys, arrays=raid(), processes=nvidia(True),
                devices={p.name:read(p/'diskseq') for p in listing(SYS/'block') if not p.name.startswith('loop')},
                pciLinks={p.name:pcie(p.name) for p in listing(Path('/sys/bus/pci/devices'))
                          if read(p/'vendor')=='0x10de' or read(p/'class','').startswith(('0x0104','0x0107','0x0108'))})


def parse_smart(raw, rc):
    try:
        data = json.loads(raw)
    except ValueError:
        return dict(status='命令失败')
    msg = ' '.join(str(m.get('string','')) for m in data.get('smartctl',{}).get('messages',[])).lower()
    if 'standby' in msg or 'sleep mode' in msg:
        return dict(status='休眠跳过')
    if 'permission' in msg:
        return dict(status='权限不足')
    if rc < 0 or rc & 3:
        return dict(status='无法读取或透传不支持')
    attrs = {str(a['id']):a.get('raw',{}).get('value') for a in data.get('ata_smart_attributes',{}).get('table',[])
             if a.get('id') in (5,188,197,198,199)}
    nv = data.get('nvme_smart_health_information_log',{})
    passed = data.get('smart_status',{}).get('passed')
    return dict(status='健康告警' if rc & 248 or passed is False else '部分命令失败' if rc & 4 else
                'PASSED' if passed else '未知', code=rc, serial=data.get('serial_number'),
                temp=data.get('temperature',{}).get('current'), attrs=attrs, media=nv.get('media_errors'),
                wear=nv.get('percentage_used'), warning=nv.get('critical_warning'),
                sata=data.get('interface_speed',{}).get('current',{}).get('string'))


def smart():
    health = {}
    for p in listing(SYS/'block'):
        if not re.fullmatch(r'sd[a-z]+|nvme\d+n\d+',p.name):
            continue
        dev = '/dev/'+p.name
        if not os.access(dev,os.R_OK):
            health[p.name] = dict(status='权限不足')
            continue
        if p.name.startswith('sd'):
            # No automatic protocol probe on sleeping disks, no unknown HBA passthrough.
            verified = (read(p/'device/wwid'), pci(p)) in VERIFIED_SAT and read(p/'device/vendor')=='ATA'
            if not verified and 'ata' not in [re.sub(r'\d+$','',s) for s in p.resolve().parts]:
                health[p.name] = dict(status='背板透传未核验，跳过')
                continue
            if not verified and read(p/'queue/rotational')!='0':
                help_text, _ = run('smartctl','-h')
                if 'STATUS2' not in help_text:
                    health[p.name] = dict(status='无法严格验证休眠保护，跳过')
                    continue
                mode='standby,3,4'
            else:
                mode='standby,3'
            args = ['-d','sat','-n',mode,'-j','-H','-A','-i',dev]
        else:
            args = ['-d','nvme','-j','-H','-A','-i',dev]
        raw, rc = run('smartctl',*args,timeout=6,allow_status=True)
        health[p.name] = parse_smart(raw,rc)
    return dict(health=health)


GROUPS = {f.__name__:f for f in (fast, state, inventory, ipmi, smart)}
if __name__ == '__main__':
    if len(sys.argv)==3 and sys.argv[1] in ('fast','state') and sys.argv[2]=='--native' and 'fast' in GROUPS:
        NATIVE_ONLY=True
        sys.argv.pop()
    if len(sys.argv)!=2 or sys.argv[1] not in GROUPS:
        sys.exit(2)
    t = time.monotonic()
    key = sys.argv[1]
    result = dict(schema=1, group=key, sample_unix_ms=int(time.time()*1000), monotonic_ms=int(t*1000),
                  boot=read('/proc/sys/kernel/random/boot_id'), source='system', errors=errors)
    try:
        result.update(GROUPS[key]())
    except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError):
        issue(key,'read','数据不完整或读取失败')
    result['duration_ms'] = round((time.monotonic()-t)*1000)
    print(json.dumps(result,allow_nan=False))

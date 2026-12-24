"""Generate deterministic, fictional test data locally. No host or network access."""
import json
from math import sin, cos
from pathlib import Path

root = Path(__file__).resolve().parents[1]
(root/'local').mkdir(exist_ok=True)
gib = 2**30
hba = '0000:03:00.0'
nvme = '0000:04:00.0'
link = dict(current_link_speed='8 GT/s PCIe', current_link_width=8,
            max_link_speed='8 GT/s PCIe', max_link_width=8)
cpus = [dict(id=i, socket=i//16, node=i//16, core=i%8) for i in range(32)]
drives = [dict(name=name, serial=f'DEMO-{i+1:02d}', model=model, tran=bus,
               size=size*gib, pci=hba if bus=='sas' else nvme if bus=='nvme' else None)
          for i,(name,model,bus,size) in enumerate([
              ('sda','SATA SSD 512 GB','sata',477), ('sdb','Archive HDD 8 TB','sas',7451),
              ('sdc','Mirror HDD 4 TB','sas',3725), ('sdd','Mirror HDD 4 TB','sas',3725),
              ('nvme0n1','NVMe SSD 1 TB','nvme',931)])]
inventory = dict(host='atlas-01', maker='Example Systems', model='Rack Server', board='2U',
    kernel='Linux', cpus=cpus, cpuName='Example CPU · 8 cores per socket', helper=True, storcli=True,
    hbas=[dict(host='host1', pci=hba, driver='mpt3sas', board='SAS HBA', link=link)],
    expanders=[], drives=drives,
    partitions=[dict(name=p,pkname=p[:-1]) for p in ('sda1','sdc1','sdd1')],
    mounts=[dict(name='sda1', fs='ext4', paths=[dict(path='/srv/cache'),dict(path='/srv/shared')],
                 used=90*gib,size=470*gib,free=360*gib),
            dict(name='md0',fs='ext4',paths=[dict(path='/srv/data',ro=False)],
                 used=1430*gib,size=3700*gib,free=2220*gib)])
bays = {0:'sdb',5:'sdc',6:'sdd'}
slots = [dict(box='ENC-01',id=i,element=f'Bay {i:02d}',disk=bays.get(i),
              path=f'/example/port{i}/disk' if i in bays else None,
              status='occupied' if i in bays else 'not installed') for i in range(8)]
phys = [dict(name=f'phy-{i}',id=i,rate='6.0 Gb/s',links=[f'/example/port{i}'],counts=[0,0,0,0])
        for i in bays]
array = dict(name='md0',level='raid1',metadata='1.2',state='clean',ro=False,flags='[UU]',degraded=0,
             action='idle',size=3725*gib//512,members=[dict(name=n,role=i,state='in_sync',errors=0)
             for i,n in enumerate(('sdc1','sdd1'))])
card = dict(uuid='GPU-DEMO',name='Example GPU',temp=54,pstate='P2',power=142,limit=250,
            util=46,used=14976,total=16384,fan=None,ecc=0)
state = dict(hw=[dict(chip='coretemp',name=f'Package id {i}',value=44+i*2,unit='°C') for i in range(2)]
             +[dict(chip='nvme',name='Composite',value=39,unit='°C')],
             processes=[dict(uuid=card['uuid'],name='render-worker',used=14880,pid=1024)],
             slots=slots,phys=phys,arrays=[array],pciLinks={hba:link,nvme:dict(link,current_link_width=4,current_link_speed='16 GT/s PCIe')},
             interfaces=[dict(name='eth0',physical=True,status='up',speed=10000,driver='example')])
sensors = [dict(name=n,value=v,unit=u,status='ok',limits=[None]*3+[80,None,None] if u=='degrees C' else [None]*6)
           for n,v,u in [('Inlet_Temp',21,'degrees C'),('Outlet_Temp',30,'degrees C'),
                         ('Total_Power',286,'Watts'),('Fan_1',3200,'RPM'),('Aux',None,'degrees C')]]
health = {d['name']:dict(serial=d['serial'],temp=30+i,status='PASSED',
          sata='6.0 Gb/s' if d['tran']!='nvme' else None,attrs={'5':0,'197':0,'199':0})
          for i,d in enumerate(drives)}
history=[]
for i in range(151):
    history.append(dict(t=1704103200000+2000*i,interval=2000,
        cpu=28+7*sin(i/8)+4*cos(i/3)+3*sin(i*1.7),mem=55+i/30+sin(i/7),
        gpu=43+12*sin(i/10)+7*cos(i/4)+4*sin(i),vram=85+i/22+sin(i/6)))
history[-1].update(cpu=32,mem=60,gpu=46,vram=91.40625)
def counters(k):
    return dict(boot='fixture',monotonic_ms=2000*k,
                cpu={'cpu'+str(i):[25*k,0,7*k,68*k,0,0,0,0] for i in [*range(32),'']},
                disks={d['name']:[40*k,40000*k,80*k,20*k,12000*k,30*k,90*k] for d in drives},
                nets={'eth0':[4600000*k,1200000*k,0,0,0,0]})
fast=dict(**counters(2),previous=counters(1),gpu=[card],history=history,load=[3.1,3.2,3.4],
          mem=dict(MemTotal=128*2**20,MemAvailable=round(51.2*2**20),Cached=4*2**20))
groups=dict(fast=fast,inventory=inventory,state=state,ipmi=dict(sensors=sensors),
            smart=dict(health=health),hba=dict(temperatures={hba:52},controllers={}))
for key,data in groups.items():
    data.update(schema=1,source='fixture',group=key,boot='fixture',errors=[])
(root/'local/demo.json').write_text(json.dumps(groups,ensure_ascii=False),encoding='utf8')

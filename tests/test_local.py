from pathlib import Path
import json
import os
import shutil
import stat
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

root = Path(__file__).resolve().parents[1]
sys.path[:0]=[str(root/'src'),str(root/'tools')]
import collector as c
import journal as j
import manage as m


class TestCollector(unittest.TestCase):
    def test_hba_identity(self):
        card={'Driver Name':'mpt3sas','Product Name':'Demo HBA','Bus Number':3,
              'Domain ID':0,'Device Number':0,'Function Number':0}
        reading={'Controller Properties':[{'Ctrl_Prop':'ROC temperature(Degree Celsius)','Value':'58'}]}
        def response(index,data):
            return json.dumps({'Controllers':[{'Command Status':{'Controller':index,'Status':'Success'},
                                              'Response Data':data}]}),0
        for index,expected in [(0,{'0000:03:00.0':58}),(1,{})]:
            with patch.object(c,'run',side_effect=[response(0,card),response(index,reading)]) as run:
                self.assertEqual(c.hba()['temperatures'],expected)
                self.assertEqual(run.call_args.args,('storcli64','/call','show','temperature','J','nolog'))

    def test_hwraid(self):
        first={'PCI Address':'00:0b:00:00','Driver Name':'megaraid_sas',
               'VD LIST':[{'DG/VD':'0/2','TYPE':'RAID5','State':'Dgrd'}],
               'PD LIST':[{'EID:Slt':'11:0','DID':1,'DG':0,'State':'Onln'},
                          {'EID:Slt':'11:3','DID':2,'DG':'-','State':'GHS'}]}
        second={**first,'PCI Address':'00:0c:00:00','PD LIST':[]}
        with patch.object(c,'storcli',side_effect=[{0:first,1:second,2:{}},{}]):
            cards=c.hba()['controllers']
        a=cards['0000:0b:00.0']
        self.assertEqual(a['volumes'][0]['state'],'Dgrd')
        self.assertEqual(a['volumes'][0]['group'],a['disks'][0]['group'])
        self.assertIsNone(a['disks'][1]['group'])
        self.assertEqual(cards['0000:0c:00.0']['disks'],[])

    def test_native(self):
        with patch.object(c,'NATIVE_ONLY',True),patch.object(c,'run') as run:
            self.assertEqual(c.nvidia(),[])
            self.assertEqual(c.nvidia(True),[])
            run.assert_not_called()
        with tempfile.TemporaryDirectory(dir=root/'local') as tmp:
            sysfs=Path(tmp)
            p=sysfs/'enclosure'/'A'/'SLOT 001'
            p.mkdir(parents=True)
            for k,v in dict(type='device',slot='1',status='not installed').items():
                (p/k).write_text(v)
            with patch.object(c,'SYS',sysfs):
                slots,_=c.sas()
            self.assertEqual([(x['box'],x['id']) for x in slots],[('A',1)])

    def test_journal(self):
        sample={'source':'system','group':'hba','temperatures':{'0000:03:00.0':58}}
        line=j.encode(json.dumps({'group':'hba','sample':sample}).encode())
        self.assertEqual(json.loads(line)['sample'],sample)
        self.assertTrue(line.endswith(b'\n'))
        for bad in [{},{'group':'fast','sample':sample},{'group':'hba','sample':dict(sample,source='demo')},
                    {'group':'hba','sample':sample,'path':'other'}]:
            with self.assertRaises(ValueError):
                j.encode(json.dumps(bad).encode())
        with patch.object(j.os,'open',return_value=10) as op,patch.object(j.os,'close'), \
                patch.object(j.os,'O_DIRECTORY',0,create=True),patch.object(j.os,'O_NOFOLLOW',0,create=True), \
                patch.object(j,'settings',return_value=('/mnt/demo','example')),patch.object(j,'verified_mount',return_value=False):
            with self.assertRaises(ValueError):
                j.logdir()
            op.assert_called_once()

    def test_rotation(self):
        self.assertEqual((j.MAX_BYTES,j.KEEP),(500_000_000,10))
        self.assertFalse(j.rotate({0:499_999_999},1,None))
        with self.assertRaises(ValueError):
            j.rotate({},500_000_001,None)
        files={}
        def move(a,b):
            files[b]=files.pop(a)
        for counter in range(16):
            sizes={i:500_000_000 for i in range(len(files))}
            j.rotate(sizes,1,move)
            files[j.filename(0)]=counter
            self.assertLessEqual(len(files),10)
        self.assertEqual([files[j.filename(i)] for i in range(10)],list(range(15,5,-1)))

    def test_journal_bytes(self):
        # Use actual local data files, adapting Linux dir_fd and permissions on Windows.
        with tempfile.TemporaryDirectory(dir=root/'local') as tmp:
            folder=Path(tmp)
            def adapt(st):
                return SimpleNamespace(st_uid=1,st_size=st.st_size,st_mode=stat.S_IFREG|0o600,
                                       st_nlink=st.st_nlink,st_dev=st.st_dev)
            def opened(name,flags,mode,dir_fd):
                return os.open(folder/name,flags|getattr(os,'O_BINARY',0),mode)
            def moved(a,b,**kwargs):
                os.replace(folder/a,folder/b)
            def info(fd):
                return adapt(folder.stat() if fd==-1 else os.fstat(fd))
            api=SimpleNamespace(open=opened,close=os.close,write=os.write,ftruncate=os.ftruncate,
                getuid=lambda:1,stat=lambda name,**kw:adapt((folder/name).stat()),fstat=info,replace=moved,
                O_APPEND=os.O_APPEND,O_WRONLY=os.O_WRONLY,O_CREAT=os.O_CREAT,O_NOFOLLOW=0,O_NONBLOCK=0)
            locks=SimpleNamespace(flock=lambda *a:None,LOCK_EX=1)
            with patch.object(j,'os',api),patch.object(j,'MAX_BYTES',8),patch.dict(sys.modules,fcntl=locks):
                for n in range(24):
                    result=j.append(-1,f'{n:03d}\n'.encode())
                    self.assertEqual(result,dict(size=4*(n%2+1),files=min(10,n//2+1)))
                self.assertEqual(len(list(folder.iterdir())),10)
                self.assertEqual((folder/j.filename(9)).read_bytes(),b'004\n005\n')
                self.assertEqual((folder/j.filename(0)).read_bytes(),b'022\n023\n')

    def test_ipmi(self):
        rows=c.parse_ipmi('X | 0x0 | discrete | 0x8080 | na | na | na | na | na | na\nT | N/A | degrees C | na | na | 0 | na | na | 90 | na')
        self.assertEqual(rows[0]['status'],'0x8080')
        self.assertEqual(rows[0]['value'],'0x0')
        self.assertIsNone(rows[1]['value'])
        self.assertEqual(rows[1]['limits'],[None,0,None,None,90,None])
        with patch.object(c.os,'access',return_value=False):
            self.assertEqual(c.ipmi(),{})
            self.assertEqual(c.errors[-1]['kind'],'permission')

    def test_smart(self):
        def message(s):
            return json.dumps(dict(smartctl=dict(messages=[dict(string=s)])))
        self.assertEqual(c.parse_smart(message('Device is in STANDBY mode'),3)['status'],'休眠跳过')
        self.assertEqual(c.parse_smart(message('Permission denied'),2)['status'],'权限不足')
        data=json.dumps({'smart_status':{'passed':False},'ata_smart_attributes':{'table':[{'id':199,'raw':{'value':38}}]}})
        health=c.parse_smart(data,8)
        self.assertEqual(health['attrs']['199'],38)
        self.assertEqual(health['status'],'健康告警')

    def test_gpu(self):
        rows='uuid0, Example, 01, 555, 48, 5, 512, 8192, 60, 250, P0, [N/A], 0\nuuid1, Card, 02, 580, 32, 30, 2, 40, 20, 30, P1, 45, [N/A]'
        with patch.object(c,'run',return_value=(rows,0)):
            cards=c.nvidia()
            self.assertIsNone(cards[0]['fan'])
            self.assertEqual(cards[1]['util'],30)
            self.assertIsNone(cards[1]['ecc'])
        with patch.object(c,'run',return_value=('uuid0, 318, /opt/user/bin/command, 39',0)):
            self.assertEqual(c.nvidia(True)[0]['name'],'command')

    def test_mounts(self):
        raw='1 0 8:1 / /mnt/ssd rw - ext4 /dev/sda1 rw\n2 0 8:1 /shared /home/test ro - ext4 /dev/sda1 rw'
        stat=SimpleNamespace(f_frsize=1,f_blocks=100,f_bfree=41,f_bavail=31)
        with patch.object(c,'read',return_value=raw),patch.object(c.os,'statvfs',return_value=stat,create=True) as access:
            mounts=c.mounts([{'maj:min':'8:1','name':'sda1','uuid':'a'},{'maj:min':'9:0','name':'md0','uuid':'b'}])
            self.assertEqual(access.call_count,1)
            self.assertEqual(len(mounts),1)
            self.assertEqual(len(mounts[0]['paths']),2)
            self.assertTrue(mounts[0]['paths'][1]['ro'])
            self.assertEqual(mounts[0]['used'],59)
            self.assertEqual(mounts[0]['free'],31)
            self.assertNotIn('/data',str(mounts))

    def test_upgrade_from_single_language(self):
        with tempfile.TemporaryDirectory(dir=root/'local') as tmp:
            folder=Path(tmp)
            for name in m.LEGACY:
                shutil.copyfile(root/name if name=='LICENSE' else root/'src'/name,folder/name)
            path=folder/'manifest.json'
            path.write_bytes(path.read_bytes().replace(b'Hardware Monitor','硬件监控'.encode()))
            (folder/m.SUMS).write_bytes(m.manifest(folder,m.LEGACY).encode())
            m.verify(folder)
            with self.assertRaises(ValueError):
                m.verify(folder,m.digest(folder/m.SUMS))
            (folder/'po.zh.js').write_bytes(b'')
            with self.assertRaises(ValueError):
                m.verify(folder)

    def test_lifecycle(self):
        with tempfile.TemporaryDirectory(dir=root/'local') as tmp:
            home=Path(tmp)
            parent,target,archive=m.locations(home)
            stage='.hwm-'+'a'*32
            def install(files=m.FILES):
                m.change(home,'prepare',stage)
                incoming=parent/stage
                for name in files:
                    shutil.copyfile(root/name if name=='LICENSE' else root/'src'/name,incoming/name)
                (incoming/m.SUMS).write_bytes(m.manifest(incoming,files).encode())
                with self.assertRaises(ValueError):
                    m.change(home,'install',stage,'0'*64)
                m.change(home,'install',stage,m.digest(incoming/m.SUMS))
            install()
            m.verify(target)
            self.assertEqual((target/'LICENSE').read_bytes(),(root/'LICENSE').read_bytes())
            install()
            self.assertEqual(len(list(archive.iterdir())),1)
            m.change(home,'rollback')
            m.verify(target)
            self.assertTrue((target/'journal.py').exists())
            m.change(home,'uninstall')
            self.assertFalse(target.exists())
            m.change(home,'rollback')
            (target/'unknown').write_text('user file')
            with self.assertRaises(ValueError):
                m.change(home,'uninstall')
            self.assertTrue((target/'unknown').exists())


if __name__=='__main__':
    unittest.main()

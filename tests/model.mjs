import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {Baseline,cpuUsage,io,rates,slotStatus,mappedPhys,degraded,sensorAlert,phyKey,memory} from '../src/model.js'
const data=JSON.parse(readFileSync('local/demo.json'))
const {fast,inventory,state,ipmi}=data
assert.equal(inventory.cpus.length,32)
assert.equal(new Set(inventory.cpus.map(c=>c.socket)).size,2)
assert.equal(fast.gpu[0].fan,null)
assert.equal(fast.gpu[0].util,46)
assert.equal((fast.gpu[0].used*100/fast.gpu[0].total).toFixed(1),'91.4')
assert.equal(inventory.mounts.filter(x=>x.name==='sda1').length,1)
assert.equal(inventory.mounts.find(x=>x.name==='sda1').paths.length,2)
assert.equal(ipmi.sensors.find(x=>x.name==='Inlet_Temp').value,21)
assert.equal(ipmi.sensors.find(x=>x.name==='Aux').value,null)
assert.ok(!ipmi.sensors.some(sensorAlert))
assert.equal(sensorAlert({...ipmi.sensors[0],value:86}),true)
assert.deepEqual(cpuUsage([[20,0,10,60,10,0,0,0]]),{use:30,wait:10})
assert.equal(memory({MemTotal:100,MemAvailable:40}).used,60)
assert.equal(memory({MemTotal:100}).used,null)
assert.deepEqual(io([[2,16,10,1,20,4,300]],2),{read:4096,write:5120,iops:1.5,rlat:5,wlat:4,busy:15})
assert.equal(io([[2,16,10,1,20,4,300],[1,0,8,0,0,0,0]],2).rlat,6)
assert.equal(io([[0,0,0,0,0,0,0]],1).rlat,null)
const a={boot:'a',cpu:{cpu:[20,0,10,60,10,0,0,0]},disks:{sda:[2,16,10,1,20,4,300]},nets:{eth0:[125000000,0,0,0,1,0]},monotonic_ms:2000}
const b={boot:'a',cpu:{cpu:[0,0,0,0,0,0,0,0]},disks:{sda:[0,0,0,0,0,0,0]},nets:{eth0:[0,0,0,0,0,0]},monotonic_ms:1000}
assert.equal(rates(a,b,{}, {interfaces:[{name:'eth0',speed:1000}]}).nets.eth0.rxPct,100)
assert.equal(rates(a).cpu.use,undefined)
assert.equal(rates(a,{...b,boot:'b'}).cpu.use,undefined)
assert.equal(rates({...b,monotonic_ms:3000},a).drives.sda.read,undefined)
assert.equal(degraded(state.arrays[0]),false)
assert.equal(degraded({...state.arrays[0],degraded:1,flags:'[U_]'}),true)
const base=new Baseline()
const phy=state.phys[1],slot=state.slots[6]
phy.links=['/test/end_device-1'];slot.path=phy.links[0]+'/test'
assert.equal(mappedPhys(slot,state.phys)[0],phy)
base.update(state);base.update(state)
assert.equal(base.events.length,0)
phy.counts=[1,0,0,0]
base.update(state)
assert.deepEqual(base.delta[phyKey(phy)],[1,0,0,0])
assert.equal(base.events.length,1)
phy.counts=[0,0,0,0];base.update(state)
assert.equal(base.delta[phyKey(phy)],null)
slot.seq=22;phy.counts=[2,0,0,0];base.update(state)
assert.equal(base.events.length,1)
slot.disk=null;slot.path=null;slot.status=null;base.update(state)
assert.equal(slotStatus(slot,true),'映射未知')
assert.equal(base.lost.size,0)
slot.status='OK'
assert.equal(slotStatus(slot,true),'SES 有设备，系统无块设备')
slot.status='not installed';base.update(state)
assert.equal(base.lost.size,1)
assert.equal(slotStatus(slot,false),'空槽')
assert.equal(slotStatus(slot,true),'原在线盘消失')
base.update({...state,boot:'reboot'})
assert.equal(base.events.length,0)
base.update(data.smart,inventory)
data.smart.health.sdd.attrs['199']++
base.update(data.smart,inventory)
assert.equal(base.smart.sdd['199'],1)
data.smart.health.sdd.serial='replacement'
base.update(data.smart,inventory)
assert.equal(base.smart.sdd['199'],undefined)
console.log('Model: synthetic data, rates, hotplug, reboot, degraded RAID, SMART, PHY, IPMI PASS')

import {validateProfile,bayLayout,controllerSlots,sensorReading} from '../src/model.js'
const shelves=[{box:'A',element:'Bay-1',id:1,disk:'sda'},{box:'B',element:'Bay-1',id:1,disk:'sdb'}]
const drives=[{name:'sda',serial:'AA'},{name:'sdb',serial:'BB'},{name:'nvme0n1',wwn:'CC'}]
const layout=bayLayout(shelves,drives,validateProfile({panels:[{name:'Shelf',columns:2,box:'B',slots:[1,null,{wwn:'CC'}]}]}))
assert.deepEqual(layout.panels[0].items.map(x=>x.disk),['sdb',undefined,'nvme0n1'])
assert.equal(layout.panels[1].items[0].disk,'sda')
assert.equal(layout.extras.length,0)
const ambiguous=bayLayout(shelves,drives,validateProfile({panels:[{name:'Shelf',slots:[1]}]}))
assert.ok(ambiguous.panels[0].items[0].unknown)
assert.equal(ambiguous.panels.length,3)
assert.throws(()=>validateProfile({panels:[{name:'Shelf',slots:[1,1]}]}))
assert.throws(()=>validateProfile({intervals:{smart:1}}))
const card={disks:[{enclosure:'32',slot:1,id:0,group:0}]}
const hwslots=controllerSlots({'0000:05:00.0':card,'0000:07:00.0':card})
assert.equal(bayLayout(hwslots,[],validateProfile({})).panels.length,2)
const cfg=validateProfile({sensors:{Inlet_Temp:'Board'}})
const hw=[{chip:'chip',name:'Board',unit:'°C',value:22}]
const sensors=[{name:'Board',unit:'degrees C',value:30}]
assert.equal(sensorReading('Inlet_Temp',cfg,hw,sensors).value,22)
assert.equal(sensorReading('Inlet_Temp',cfg,[],sensors).value,30)
assert.deepEqual(sensorReading('Inlet_Temp',cfg,[...hw,...hw]),{})
console.log('Multiple enclosures, RAID, manual layouts and sensors PASS')

import {resolveLanguage,selectLanguage,message,tr} from '../src/i18n.js'
assert.equal(resolveLanguage('auto','zh_TW','en-US'),'zh')
assert.equal(resolveLanguage('auto','en','zh-CN'),'en')
assert.equal(resolveLanguage('auto','de','zh-CN'),'en')
assert.equal(resolveLanguage('auto',undefined,'zh-Hans'),'zh')
assert.equal(resolveLanguage('en','zh_CN'),'en')
selectLanguage('en')
assert.equal(message('IPMI · 采集超时，CLI · 命令退出码 2'),'IPMI · Collection timed out, CLI · Exit code 2')
assert.equal(message('槽 3 原在线盘消失'),'Bay 3 previously online drive missing')
assert.equal(tr('权限不足'),'Permission denied')
assert.equal(tr('机箱 A'),'机箱 A')
selectLanguage('zh')
assert.equal(message('IPMI · 采集超时'),'IPMI · 采集超时')
console.log('Language selection, fallback and collector messages PASS')

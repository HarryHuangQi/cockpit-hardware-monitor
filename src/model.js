export const finite = Number.isFinite
export const ratio = (a,b) => finite(a) && finite(b) && b>0 ? 100*a/b : null
const sum = a => a.reduce((v,n)=>v+n,0)
function diff(a,b) {
  if (!a || !b || a.length!==b.length || !a.every((x,i)=>finite(x)&&finite(b[i])&&x>=b[i])) return null
  return a.map((x,i)=>x-b[i])
}
export function cpuUsage(rows) {
  if (!rows.length || rows.some(r=>!r)) return {}
  const fields=rows[0].map((_,i)=>sum(rows.map(r=>r[i])))
  const total=sum(fields)
  return {use:ratio(total-fields[3]-fields[4],total), wait:ratio(fields[4],total)}
}
export function io(rows,seconds) {
  if (!rows.length || rows.some(r=>!r) || !(seconds>0)) return {}
  const [r,rs,rt,w,ws,wt,busy]=rows[0].map((_,i)=>sum(rows.map(r=>r[i])))
  return {read:rs*512/seconds,write:ws*512/seconds,iops:(r+w)/seconds,
    rlat:r?rt/r:null,wlat:w?wt/w:null, busy:rows.length===1?ratio(busy,seconds*1000):null}
}
export function rates(a,b,inv={},state={}) {
  const empty={cpu:{},cores:{},sockets:{},drives:{},hbas:{},nets:{}}
  if (!a || !b || a.boot!==b.boot || !(a.monotonic_ms>b.monotonic_ms)) return empty
  const t=(a.monotonic_ms-b.monotonic_ms)/1000, deltas={}, blocks={}
  for (const [key,v] of Object.entries(a.cpu)) {
    deltas[key]=diff(v,b.cpu[key])
    empty.cores[key]=cpuUsage([deltas[key]])
  }
  empty.cpu=empty.cores.cpu||{}
  for (const s of new Set(inv.cpus?.map(c=>c.socket))) {
    empty.sockets[s]=cpuUsage(inv.cpus.filter(c=>c.socket===s && a.cpu['cpu'+c.id]).map(c=>deltas['cpu'+c.id]))
  }
  for (const [key,v] of Object.entries(a.disks)) {
    blocks[key]=diff(v,b.disks[key])
    empty.drives[key]=io([blocks[key]],t)
  }
  for (const h of inv.hbas||[]) {
    if (h.pci) empty.hbas[h.pci]=io(inv.drives.filter(d=>d.pci===h.pci).map(d=>blocks[d.name]),t)
  }
  for (const n of state.interfaces||[]) {
    const d=diff(a.nets[n.name],b.nets[n.name])
    if(d) empty.nets[n.name]={rx:d[0]/t,tx:d[1]/t,rxPct:ratio(d[0]*8,n.speed*1e6*t),
      txPct:ratio(d[1]*8,n.speed*1e6*t),errors:d[2]+d[3],drops:d[4]+d[5]}
  }
  return empty
}
export function memory(m={}) {
  return {used:finite(m.MemTotal)&&finite(m.MemAvailable)?m.MemTotal-m.MemAvailable:null,
    total:m.MemTotal,available:m.MemAvailable}
}
export function slotKey(s) {return s.box+'/'+s.element}
export function slotStatus(s, lost) {
  if (!s.status || s.id==null || /unknown|unavailable|unsupported/i.test(s.status)) return '映射未知'
  if (s.disk) return '在线'
  if (s.path || !/not installed|empty/i.test(s.status)) return 'SES 有设备，系统无块设备'
  return lost?'原在线盘消失':'空槽'
}
export const degraded = a => a.degraded>0 || a.flags?.includes('_') || a.members?.some(m=>m.state?.includes('faulty'))
export function memberships(inv,state){
  return (state.arrays||[]).flatMap(array=>array.members.map(member=>{
    const partition=inv.partitions?.find(x=>x.name===member.name)
    const name=member.disk||partition?.pkname||member.name
    const matches=x=>!member.seq||!x.seq||member.seq===x.seq
    const drive=inv.drives?.find(x=>x.name===name&&matches(x))
    const slot=state.slots?.find(x=>x.disk===name&&matches(x))
    return {array,member,drive,slot,name}
  }))
}
export const sensorAlert = s => {
  if (!finite(s.value) || s.unit==='discrete') return false
  return /^(cr|nr|nc|lnc|lcr|lnr|unc|ucr|unr)$/i.test(s.status) ||
    s.limits?.some((n,i)=>finite(n)&&(i<3?s.value<=n:s.value>=n))
}
export const phyKey = p => [p.pci,p.addr,p.parent,p.name,p.id].join('/')
export function mappedPhys(slot,phys) {
  return phys.filter(p=>slot.path && p.links?.some(l=>slot.path.startsWith(l+'/')))
}
export class Baseline {
  constructor(){this.reset()}
  reset(){
    this.ports=new Map(); this.disks=new Map(); this.seen=new Set()
    this.delta={}; this.smart={}; this.lost=new Set(); this.events=[]
  }
  event(message,when,page='sas'){
    this.events.unshift({message,when,page})
    this.events.length=Math.min(60,this.events.length)
  }
  update(s,inv) {
    if (this.boot!==s.boot) {this.reset(); this.boot=s.boot}
    if (s.slots) {
      const next=new Map()
      const identity=s.slots.map(x=>[x.box,x.id,x.disk,x.seq,x.sas,x.path].join(':')).join('|')
      for (const p of s.phys) {
        const key=phyKey(p), old=this.ports.get(key)
        const d=old?.identity===identity && old.rate===p.rate ? diff(p.counts,old.counts) : null
        this.delta[key]=d
        if(d?.some(x=>x>0)){
          const slot=s.slots.find(x=>mappedPhys(x,[p]).length)
          this.event(p.name+(slot?' · 槽 '+slot.id:'')+' 新增错误 +'+sum(d),s.sample_unix_ms)
        }
        next.set(key,{identity,rate:p.rate,counts:[...p.counts]})
      }
      this.ports=next
      for(const x of s.slots){
        const key=slotKey(x)
        if (x.disk){this.seen.add(key);this.lost.delete(key)}
        else if(slotStatus(x,this.seen.has(key))==='原在线盘消失' && !this.lost.has(key)){
          this.lost.add(key);this.event('槽 '+x.id+' 原在线盘消失',s.sample_unix_ms)
        }
      }
      const signature=JSON.stringify([identity,s.devices,s.interfaces?.map(x=>[x.name,x.index])])
      if(this.signature!==signature){
        this.signature=signature;this.disks.clear();this.smart={}
        return true
      }
    }
    if(s.health){
      const next=new Map()
      for(const [name,item] of Object.entries(s.health)){
        const drive=inv?.drives?.find(d=>d.name===name)
        const id=[drive?.wwn,item.serial||drive?.serial,drive?.seq].join('/')
        const old=this.disks.get(id)
        this.smart[name]={}
        if(!item.serial && !drive?.serial && !drive?.wwn) continue
        for(const [k,v] of Object.entries(item.attrs||{})){
          const delta=diff([v],[old?.[k]])?.[0]
          this.smart[name][k]=delta
          if(delta>0) this.event(name+' · SMART '+k+' 原始值 +'+delta,s.sample_unix_ms,'disk')
        }
        next.set(id,{...item.attrs})
      }
      this.disks=next
    }
    return false
  }
}

export const periods={fast:2,state:8,inventory:120,ipmi:45,smart:300,hba:60}
export const minimum={fast:1,state:3,inventory:30,ipmi:30,smart:60,hba:30}
export function validateProfile(raw){
  const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
  const text=x=>typeof x==='string'&&x.trim().length>0&&x.length<=160
  const check=(ok,key)=>{if(!ok)throw Error('请检查 '+key)}
  const integer=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max
  check(obj(raw),'JSON')
  const {columns=0,panels=[],intervals={},disabled=[],sensors={},interfaces=[],nativeOnly=false}=raw
  check(integer(columns,0,32),'columns (0–32)')
  check(typeof nativeOnly==='boolean','nativeOnly')
  check(Array.isArray(disabled)&&disabled.every(x=>['smart','hba','ipmi'].includes(x)),'disabled')
  check(Array.isArray(interfaces)&&interfaces.every(text),'interfaces')
  check(obj(sensors)&&Object.values(sensors).every(text),'sensors')
  check(obj(intervals),'intervals')
  for(const [key,value] of Object.entries(intervals))
    check(Object.hasOwn(minimum,key)&&integer(value,minimum[key],3600),'intervals.'+key)
  check(Array.isArray(panels)&&panels.length<=64,'panels')
  const assigned=new Set()
  for(const [i,p] of panels.entries()){
    const key='panels['+i+']'
    check(obj(p)&&text(p.name)&&integer(p.columns??columns,0,32)&&(!('box' in p)||text(p.box)),key)
    check(Array.isArray(p.slots)&&p.slots.length>0&&p.slots.length<=512,key+'.slots')
    for(const item of p.slots){
      if(item===null)continue
      const byId=integer(item,0,65535)
      check(byId||obj(item)&&['serial','wwn'].filter(k=>text(item[k])).length===1,key+'.slots')
      const id=byId?JSON.stringify([p.box||'',item]):JSON.stringify(item.serial?['serial',item.serial]:['wwn',item.wwn])
      check(!assigned.has(id),key+' 重复位置')
      assigned.add(id)
    }
  }
  return {...raw,panels,columns,intervals:{...periods,...intervals},sensors,interfaces,disabled,nativeOnly}
}

export function controllerSlots(controllers={}){
  return Object.entries(controllers).flatMap(([pci,c])=>c.disks.filter(d=>d.slot!=null).map((d,i)=>({
    box:'RAID '+pci+' / '+d.enclosure,id:d.slot,element:'PD '+(d.id??i),
    disk:'PD '+(d.id??'?'),status:d.state,physical:d,controller:pci
  })))
}
export function bayLayout(slots,drives,profile){
  const used=new Set(), panels=[], placements=new Map()
  const boxes=[...new Set(slots.map(s=>s.box))].sort()
  const unique=xs=>xs.length===1?xs[0]:null
  const place=(s,name)=>{
    if(!s||used.has(slotKey(s)))return null
    used.add(slotKey(s))
    if(s.disk&&!s.physical)placements.set(s.disk,name+' · '+s.id)
    return s
  }
  for(const panel of profile.panels){
    const box=panel.box??(boxes.length===1?boxes[0]:null)
    const items=panel.slots.map((item,i)=>{
      let slot
      if(Number.isInteger(item)){
        slot=unique(slots.filter(s=>s.box===box&&s.id===item))
      }else if(item){
        const d=unique(drives.filter(x=>item.serial?item.serial===x.serial:item.wwn===x.wwn))
        if(d){
          const found=slots.filter(s=>!s.physical&&s.disk===d.name)
          slot=found.length?unique(found):{box:'manual',element:d.name,disk:d.name,id:i+1,status:'configured',manual:true}
        }
      }
      return place(slot,panel.name)||{box:box||panel.name,id:Number.isInteger(item)?item:i+1,unknown:true}
    })
    panels.push({name:panel.name,columns:panel.columns??profile.columns,items})
  }
  for(const box of boxes){
    const items=slots.filter(s=>s.box===box&&!used.has(slotKey(s))).sort((a,b)=>a.id-b.id)
    if(!items.length)continue
    const name=(items[0].physical?'':'SES ')+box
    for(const s of items)place(s,name)
    panels.push({name,columns:profile.columns,items})
  }
  return {panels,placements,extras:drives.filter(d=>!placements.has(d.name))}
}

export function sensorReading(key,profile,hw=[],ipmi=[]){
  const param=profile.sensors[key]||key
  const power=key==='Total_Power'
  const match=hw.filter(h=>h.unit===(power?'W':'°C')&&finite(h.value)&&
    (param===h.chip+'/'+h.name||param===h.pci+'/'+h.chip+'/'+h.name||param===h.name||
     (power&&!profile.sensors[key]&&h.chip==='power_meter')))
  if(match.length===1)return {value:match[0].value,source:match[0].chip+' · '+match[0].name}
  const rows=ipmi.filter(s=>s.name===param&&finite(s.value)&&s.unit===(power?'Watts':'degrees C'))
  return rows.length===1?{value:rows[0].value,source:'IPMI · '+param}:{}
}

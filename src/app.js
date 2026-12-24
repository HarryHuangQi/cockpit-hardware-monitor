import {icon,svg,gauge} from './icons.js'
import {finite,ratio,rates,memory,slotStatus,slotKey,phyKey,mappedPhys,degraded,sensorAlert,Baseline,memberships} from './model.js'
const $=s=>document.querySelector(s)
const tabs={home:'总览',gpu:'GPU',cpu:'CPU / 内存',sas:'SAS / 背板',disk:'磁盘 / RAID',net:'网络',ipmi:'IPMI'}
const groups={fast:'快速指标',state:'硬件状态',inventory:'硬件清单',ipmi:'IPMI',smart:'SMART',hba:'直通卡温度'}
const demo=window.preview?.demo, source=demo?'离线预览':window.preview?'SSH 实时':'Cockpit'
let page='home',period=2,range=300,paused=false,selected,autoIPMI=true
const reversed=new Set()
let I={},S={},F={},B={},H={},T={},R=rates(),prev,history=[],base=new Baseline()
let meta={},jobs={},due={},rendering=false,boot
const open=new Set()
let logStatus=null, settings={},configError=false
const hasHelper=()=>elevated&&I.helper===true
const hasHBA=()=>hasHelper()&&I.storcli&&I.hbas?.some(h=>h.driver==='mpt3sas')
const logMount=()=>typeof settings.logging?.mount==='string'?settings.logging.mount:null
async function loadSettings(){
  if(window.preview){settings=window.preview.settings||{};return}
  if(!window.cockpit?.file)return
  let file
  try{
    const {home}=await cockpit.user()
    file=cockpit.file(home+'/.config/hardware-monitor/config.json',{superuser:false})
    const text=await file.read()
    if(text){
      const config=JSON.parse(text)
      if(!config||typeof config!=='object'||Array.isArray(config))throw Error()
      settings=config
    }
  }catch{configError=true}finally{file?.close()}
}
const num=(x,n=1)=>finite(x)?Number(x.toFixed(n)).toLocaleString('zh-CN',{maximumFractionDigits:n}):'—'
const fmt=(x,u='',n=1)=>finite(x)?num(x,n)+u:'—'
const pct=x=>fmt(x,'%')
const temp=x=>fmt(x,' °C')
const size=x=>finite(x)?(x>=2**40?fmt(x/2**40,' TiB',2):fmt(x/2**30,' GiB')):'—'
const speed=x=>finite(x)?(x>=1048576?fmt(x/1048576,' MiB/s',2):x>=1024?fmt(x/1024,' KiB/s'):fmt(x,' B/s')):'—'
const time=t=>t?new Date(t).toLocaleTimeString('zh-CN',{hour12:false}):'—'
const ip=name=>B.sensors?.find(s=>s.name===name)?.value
const rw=x=>x==null?'未知':x?'只读':'读写'
const join=(...a)=>a.filter(x=>x!=null&&x!=='').join(' · ')
function el(tag,cls,...children) {
  const node=document.createElement(tag)
  node.className=cls
  for(const v of children.flat(Infinity)) if(v!=null && v!==false) node.append(v instanceof Node?v:document.createTextNode(String(v)))
  return node
}
const div=(cls,...items)=>el('div',cls,...items)
const row=(...items)=>div('row',...items)
const note=(...items)=>el('span','note',...items)
const strong=x=>el('strong','',x??'—')
const badge=(text,c='good')=>el('span','badge '+c,text)
function btn(content,fn,cls='',title='') {
  const b=el('button',cls,content)
  b.onclick=fn
  if(title){b.title=title;b.setAttribute('aria-label',title)}
  return b
}
function choose(values,current,fn,label) {
  const select=el('select','')
  select.setAttribute('aria-label',label)
  for(const [v,l] of values) {
    const o=el('option','',l);o.value=v;o.selected=v===current;select.append(o)
  }
  select.onchange=()=>fn(Number(select.value))
  return select
}
function panel(title,body,action,cls='') {
  const symbol=/告警|运行状态/.test(title)?'info':/温度|IPMI|传感器/.test(title)?'ipmi':/背板|扩展|硬盘位置/.test(title)?'sas':/磁盘|RAID|md\d|SMART|文件系统/.test(title)?'disk':/CPU/.test(title)?'cpu':/GPU/.test(title)?'gpu':/网络|接口/.test(title)?'net':'chart'
  return el('section','panel '+cls,div('heading',el('h2','',icon(symbol),title),action),body)
}
function fold(title,body,id=title) {
  const d=el('details','',el('summary','',title),body)
  d.open=open.has(id)
  d.ontoggle=()=>{if(d.isConnected)d.open?open.add(id):open.delete(id)}
  return d
}
function table(labels,rows) {
  if(!rows.length)return div('empty','暂无可用数据')
  return div('scroll',el('table','',el('thead','',el('tr','',labels.map(x=>el('th','',x)))),
    el('tbody','',rows.map(cells=>el('tr','',cells.map(v=>el('td','',v??'—')))))))
}
function facts(list) {return div('facts', list.map(([k,v])=>div('',note(k),strong(v))))}
function meter(p) {
  const bar=el('i','')
  bar.style.width=(finite(p)?Math.max(0,Math.min(100,p)):0)+'%'
  return div('meter',bar)
}
function card(label,key,value,unit,subtitle,to,color='blue',percent=null) {
  return btn([div('heading',row(el('span','symbol',icon(key)),label),icon('right')),
    div('value',value,el('small','',unit)),div('sub',subtitle),
    finite(percent)?gauge(percent):el('span','watermark',icon(key))],
    ()=>go(to),'card '+color)
}
function toolbar(){
  const controls=row(btn([icon(paused?'play':'pause'),paused?'继续':'暂停'],()=>{
    paused=!paused;stop();if(!paused)restart();schedule()
  }),btn([icon('refresh'),'刷新'],()=>refresh()),choose([1,2,5,10,30].map(n=>[n,n+' 秒']),period,n=>{
    period=n;due.fast=0
  },'快速采样间隔'),btn(icon('theme'),()=>{
    const root=document.documentElement
    root.dataset.mode=root.dataset.mode==='dark'?'light':root.dataset.mode==='light'?'auto':
      matchMedia('(prefers-color-scheme: dark)').matches?'light':'dark'
  },'','切换明暗主题'))
  const live=meta.fast
  const status=demo?'模拟数据':paused?'已暂停':live?.error?'连接异常':live?.last?'采集中':'正在连接'
  const info=btn([el('i','dot'),source, ' · ',status,icon('info')],showInfo,'source '+(demo||paused?'warm':live?.error?'bad':''))
  if(!$('.mast')){
    $('#top').append(div('mast',row(div('brand',icon('sas')),div('identity')),div('actions')))
  }
  $('.identity').replaceChildren(el('h1','',I.host||'Cockpit',el('span','divider','/'),'硬件监控中心'),
    note(join(I.maker,I.model,I.board)||'服务器硬件监控'))
  $('.actions').replaceChildren(...[info,demo?null:note('更新 '+time(live?.last)),controls].filter(Boolean))
  $('nav').replaceChildren(div('navlist',Object.entries(tabs).map(([k,label])=>btn([icon(k),label],()=>go(k),k===page?'active':''))))
}
function showInfo(){
  updateInfo()
  $('#sources').showModal()
}
function updateInfo() {
  $('#info').replaceChildren(el('h2','',source+' · 采集来源'),note(join(I.host,I.kernel,I.model,I.board)),
    table(['采集组','来源','上次成功','耗时','状态'],Object.keys(groups).map(k=>{
      const m=meta[k]||{}
      return [groups[k],{fast:'/proc · nvidia-smi',state:'sysfs · MD · nvidia-smi',inventory:'DMI · lsblk · statvfs',ipmi:'ipmitool',smart:'smartctl',hba:'StorCLI · ROC'}[k],
        demo?'示例数据':time(m.last),fmt(m.ms,' ms'),m.error||m.warn||m.limited||(k==='hba'&&!hasHBA()&&!demo?(hasHelper()?'无支持的控制器或工具':accessNote()):jobs[k]?'采集中':m.last?'正常':'等待')]
    })),note('快速指标每 '+period+' 秒，硬件状态每 8 秒，清单每 2 分钟，卡温每分钟，SMART 每 5 分钟。'),
    window.preview?null:note(hasHelper()?'管理员访问已启用。IPMI、SMART 和卡温使用独立只读程序。':accessNote()),
    window.preview?null:!logMount()?note('监控日志未启用'):div('',strong('监控日志'),div('path',logMount()+'/hardware-monitor-logs/monitor.jsonl'),
        note(logStatus?.failed?'写入失败，请检查挂载和目录权限':logStatus?
          '已写入 '+time(logStatus.last)+' · 当前文件 '+fmt(logStatus.size/1e6,' / 500 MB',3)+' · '+logStatus.files+' / 10 个文件':'等待首次写入')),
    div('sub',Object.entries(I.tools||{}).map(([k,v])=>badge(k+' '+(v?'可用':'未安装'),v?'good':'warm'))))
}
function go(k){page=k;render();window.scrollTo(0,0)}
function chart() {
  const end=history.at(-1)?.t||0
  const points=history.filter(h=>h.t>=end-range*1000)
  const start=Math.min(points[0]?.t??end,end-10000)
  const keys=[['cpu','CPU'],['mem','内存'],['gpu','GPU'],['vram','显存']]
  const graph=svg('svg',{viewBox:'0 0 680 176',preserveAspectRatio:'none',class:'plot','aria-label':'当前会话负载百分比'})
  for(let i=0;i<=4;i++){
    const y=9+i*39
    graph.append(svg('line',{x1:40,x2:679,y1:y,y2:y,stroke:'var(--border)','stroke-dasharray':'4 4'}))
    const tick=svg('text',{x:0,y:y+4});tick.textContent=(100-i*25)+'%';graph.append(tick)
  }
  const legend=div('legend')
  keys.forEach(([key,label],i)=>{
    const color=['blue','teal','purple','orange'][i],stroke='var(--'+color+')'
    legend.append(row(el('i','dot '+color),label,strong(pct(points.at(-1)?.[key]))))
    let path='',gap=true,last,prior
    for(const p of points) {
      if(!finite(p[key])) {gap=true;continue}
      const x=40+638*(p.t-start)/(end-start),y=165-1.56*p[key]
      path+=(gap||p.t-prior>p.interval*2.5?'M':'L')+x+','+y+' ';gap=false;last={cx:x,cy:y};prior=p.t
    }
    if(last){
      const grad=svg('linearGradient',{id:'area'+i,x1:0,y1:0,x2:0,y2:1})
      grad.append(svg('stop',{offset:0,'stop-color':stroke,'stop-opacity':.13}),svg('stop',{offset:1,'stop-color':stroke,'stop-opacity':0}))
      const area=path.split('M').slice(1).map(segment=>{
        const firstX=segment.split(',')[0],lastX=segment.split('L').at(-1).split(',')[0]
        return 'M'+segment+'L'+lastX+' 165H'+firstX+'Z'
      }).join('')
      graph.append(grad,svg('path',{d:area,fill:'url(#area'+i+')'}),svg('path',{d:path,stroke,fill:'none','stroke-width':2.3}),svg('circle',{...last,r:4,fill:stroke,stroke:'var(--panel)','stroke-width':1.5}))
    }
  })
  const cursor=svg('line',{y1:6,y2:166,stroke:'var(--muted)','stroke-dasharray':'3 3',opacity:0})
  graph.append(cursor)
  const inspect=div('inspect')
  graph.onpointermove=graph.onpointerdown=e=>{
    const box=graph.getBoundingClientRect()
    const stamp=start+((e.clientX-box.left)/box.width*680-40)/638*(end-start)
    const p=points.reduce((best,x)=>!best||Math.abs(x.t-stamp)<Math.abs(best.t-stamp)?x:best,null)
    if(!p)return
    const x=40+638*(p.t-start)/(end-start)
    cursor.setAttribute('x1',x);cursor.setAttribute('x2',x);cursor.setAttribute('opacity',1)
    inspect.replaceChildren(strong(time(p.t)),...keys.map(([k,l])=>div('',l+'  '+pct(p[k]))))
    inspect.style.left=Math.max(0,Math.min(box.width-135,(x/680)*box.width+8))+'px'
  }
  graph.onpointerleave=()=>{cursor.setAttribute('opacity',0);inspect.replaceChildren()}
  return panel('负载趋势',[legend,div('graph',graph,inspect),div('axis',end? [start,(start+end)/2,end].map(t=>note(time(t))):['等待首轮采集'])],
    choose([[60,'近 1 分钟'],[300,'近 5 分钟'],[600,'近 10 分钟']],range,n=>{range=n;render()},'曲线范围'))
}
function alertItems(){
  const issues=[]
  const add=(title,detail,k,kind='warn')=>issues.push({title,detail,k,kind})
  for(const a of S.arrays||[]) if(degraded(a))add(a.name+' 阵列降级',a.flags,'disk')
  for(const s of S.slots||[]) if(base.lost.has(slotKey(s))||/critical|noncritical|unrecoverable/i.test(s.status)||slotStatus(s,false).startsWith('SES')) add('槽 '+s.id,slotStatus(s,true)+' · '+s.status,'sas')
  for(const x of B.sensors||[]) if(sensorAlert(x))add(x.name+' 超出阈值',x.value+' '+x.unit,'ipmi')
  for(const x of S.hw||[]) if(finite(x.crit)&&finite(x.value)&&x.value>=x.crit)add(x.name+' 达到临界值',temp(x.value),'cpu')
  for(const [d,s] of Object.entries(H.health||{})) if(s.status==='健康告警')add(d+' SMART 告警','检查磁盘健康报告','disk')
  for(const g of F.gpu||[]) if(ratio(g.used,g.total)>=90)add('显存占用 '+pct(ratio(g.used,g.total)),g.name+' · 核心 '+pct(g.util),'gpu','info')
  if(meta.ipmi?.error)add('IPMI 不可用',meta.ipmi.error+(meta.ipmi.last?' · 保留 '+time(meta.ipmi.last):''),'ipmi','info')
  if(Object.values(H.health||{}).some(d=>d.status==='权限不足'))add('SMART 权限不足',accessNote(),'disk','info')
  return issues
}
function alerts(){
  const items=alertItems()
  const critical=items.filter(x=>x.kind==='warn').length
  for(const e of base.events)items.push({title:e.message,detail:time(e.when)+' · 本次会话',k:e.page,kind:'warn'})
  const issues=items.map(({title,detail,k,kind})=>btn([icon(kind==='warn'?'warning':'info'),div('',strong(title),note(detail)),icon('right')],()=>go(k),'notice '+kind))
  if(!issues.length)issues.push(div('empty',S.arrays?'当前可读项暂无告警':'等待硬件状态'))
  return panel('告警与提示',div('notices',issues),badge(critical?critical+' 项告警':S.arrays?'可读项无活动告警':'状态未知',critical?'bad':S.arrays?'good':'warm'))
}
function splitChassis(slots) {
  return settings.layout==='12+2' && slots.length===16 &&
    new Set(slots.map(s=>s.box)).size===1 && new Set(slots.map(s=>s.id)).size===16 &&
    slots.every(s=>Number.isInteger(s.id)&&s.id>=0&&s.id<16)
}
function driveLayout(slots) {
  const extras=I.drives?.filter(d=>!slots.some(s=>s.disk===d.name))||[]
  const match=(serial,tran)=>{
    const found=extras.filter(d=>serial&&d.serial===serial&&d.tran===tran)
    return found.length===1?found[0]:null
  }
  const internal=match(settings.internalSerial,'nvme')
  const rear=splitChassis(slots)?match(settings.rearSerial,'sata'):null
  return {extras,internal,rear}
}
function slotGrid(detail=false) {
  const slots=[...(S.slots||[])].sort((a,b)=>a.box.localeCompare(b.box)||a.id-b.id)
  const raid=memberships(I,S)
  const split=splitChassis(slots)
  const live=slots.filter(s=>s.disk).length
  function side(key,title,items) {
    if(reversed.has(key))items.reverse()
    const count=items.filter(s=>s.disk).length
    const flip=()=>{if(reversed.has(key))reversed.delete(key);else reversed.add(key);render()}
    return div('bays '+key,
      div('foot',strong(title),note(count+' / '+items.length+' 在线')),
      div('slots',items.map(s=>{
      const state=slotStatus(s,base.lost.has(slotKey(s)))
      const arrays=raid.filter(r=>r.slot===s).map(r=>r.array.name)
      const label=[...new Set(arrays)].join(' / ')
      return btn([row(el('i','led'),String(s.id??'?').padStart(2,'0')),div('vents'),
        div('bayTitle',strong(s.disk||({'空槽':'空槽','原在线盘消失':'消失'}[state]||'未知')),label?badge(label,'info'):null)],
        ()=>{selected=slotKey(s);if(detail)render();else go('sas')},
        'slot '+(state==='在线'?'online':state==='空槽'?'vacant':'fault')+(detail&&selected===slotKey(s)?' picked':''),join(title,s.box,'槽 '+s.id,state,s.disk,label))
    })),detail?btn((reversed.has(key)?'还原':'反转')+title,flip,'link'):null)
  }
  const other=slots.filter(s=>s.id>=12)
  const {extras,internal,rear}=driveLayout(slots)
  const internalDrive=d=>{
    const label=d===internal?'机箱内 M.2':d.tran==='sata'?'SATA · 位置未核实':'其他磁盘'
    const reading=H.health?.[d.name]?.temp??(d===internal&&extras.filter(x=>x.tran==='nvme').length===1?S.hw?.find(x=>x.chip==='nvme'&&x.name==='Composite')?.value:null)
    return btn([strong(label),el('span','',d.name),note(d.model),note(join(d.sizeLabel||size(d.size),negotiated(d))),strong(temp(reading)),icon('right')],()=>go('disk'),'extraDrive')
  }
  return panel('硬盘位置',[
    !slots.length?div('empty','未获取到 SES 槽位'):split?
      div('chassis',side('front','前面板',slots.filter(s=>s.id<12)),
        div('bays rear',div('foot',strong('后面板'),note('2 个盘位')),
          div('rearPhysical',
            rear?btn([div('foot',strong(rear.name),note(temp(H.health?.[rear.name]?.temp))),note(rear.model),note(negotiated(rear))],()=>go('disk'),'rearBay populated'):div('rearBay','未确认'),
            div('rearBay',note('未确认'))),
          note('SATA · 盘位按配置标注'))):
      side('logical','逻辑槽位',slots),
    split?fold('其他 SES 编号 12–15（'+other.filter(s=>s.disk).length+' 个在线）',side('logical','逻辑槽位',other),'unmapped'):null,
    div('extraDrives',extras.filter(d=>d!==rear).sort((a,b)=>Number(b===internal)-Number(a===internal)).map(internalDrive)),
    ],detail?note(join(S.slots?.[0]?.box,'SES 在线 '+live)):btn(['查看背板',icon('right')],()=>go('sas'),'link'))
}
function arrayCard(a,detail=false) {
  const mount=I.mounts?.find(x=>x.name===a.name)
  const ok=!degraded(a)&&a.degraded===0&&a.flags?.includes('U')&&a.members?.length&&a.members.every(m=>m.state?.includes('in_sync'))
  const percent=ratio(mount?.used,mount?.size)
  return panel(join(a.name,a.level?.toUpperCase()),[
    row(strong(a.flags),note(a.action==='idle'?'空闲 · 无同步任务':join(a.action,a.progress)),note('降级 '+(a.degraded??'—'))),
      div('members',memberships(I,S).filter(r=>r.array===a).map(({member:m,drive,slot})=>{
        const title=join(slot?'槽 '+slot.id:null,drive?.name||'整盘待核对',m.name!==drive?.name?m.name:null)
        const content=[div('memberHeading',strong(title),badge(m.state??'未知',m.state==='in_sync'?'good':'warm')),
          note(join(drive?.model,drive?.serial?'SN '+drive.serial:null,'角色 '+(m.role??'—'),detail?'错误 '+(m.errors??'—'):null))]
        return slot?btn(content,()=>{selected=slotKey(slot);go('sas')},'member'):div('member',content)
      })),
    detail?facts([['阵列 UUID',a.uuid],['元数据',a.metadata],['内核状态',a.state],['阵列访问',rw(a.ro)],['逻辑容量',size(a.size*512)],['同步进度',a.progress]]):null,
    mount?div('mount',div('foot',note(mount.paths.map(p=>p.path+' · '+rw(p.ro)).join(' / ')),strong(pct(percent))),meter(percent),note('已用 '+size(mount.used)+' / '+size(mount.size))):note('未发现对应挂载'),
    !detail?btn(['磁盘详情',icon('right')],()=>go('disk'),'link'):null],
    badge(ok?'成员在线':degraded(a)?'阵列降级':'待核对',ok?'good':degraded(a)?'bad':'warm'))
}
function overview() {
  const m=memory(F.mem),g=F.gpu?.[0]||{},mem=ratio(m.used,m.total),vram=ratio(g.used,g.total)
  const watts=ip('Total_Power')??S.hw?.find(x=>x.chip==='power_meter'&&x.unit==='W')?.value
  const delta=finite(ip('Outlet_Temp'))&&finite(ip('Inlet_Temp'))?ip('Outlet_Temp')-ip('Inlet_Temp'):null
  const packages=S.hw?.filter(x=>x.name.startsWith('Package'))||[]
  return [
    div('cards',card('CPU 使用率','cpu',num(R.cpu.use),'%',I.cpus?new Set(I.cpus.map(c=>c.socket)).size+' 路 · '+I.cpus.length+' 线程':'等待拓扑','cpu','blue',R.cpu.use),
      card('内存使用率','mem',num(mem),'%',size(m.used*1024)+' / '+size(m.total*1024),'cpu','teal',mem),
      card('GPU 利用率','gpu',num(g.util),'%',join('显存 '+pct(vram),temp(g.temp)),'gpu','purple',g.util),
      card('整机功率','power',num(watts),'W',finite(ip('Total_Power'))?'IPMI · Total Power':finite(watts)?'ACPI · 电源计量':'无可用来源','ipmi','orange'),
      card('进出风温差','air',num(delta),'°C',finite(delta)?temp(ip('Inlet_Temp'))+' → '+temp(ip('Outlet_Temp')):'IPMI 暂无读数','ipmi','cyan')),
    div('split',chart(),alerts()),
    div('split',slotGrid(),S.arrays?.length?S.arrays.map(a=>arrayCard(a)):panel('磁盘 / RAID',note('未发现可读 MD 阵列'))),
    (packages.length||I.hbas?.length||F.gpu?.length||S.hw?.some(x=>x.chip==='nvme'))?panel('温度速览',facts([...packages.map((p,i)=>['CPU '+i,temp(p.value)]),...(F.gpu||[]).map((x,i)=>['GPU '+i,temp(x.temp)]),...(I.hbas||[]).map(h=>[h.board||'直通卡',cardTemp(h)]),...(S.hw||[]).filter(x=>x.chip==='nvme'||x.chip?.startsWith('pch')).map(x=>[join(x.chip,x.name),temp(x.value)])])):null
  ]
}
function linkInfo(l={},prefix='current'){
  return l?.[prefix+'_link_speed']?l[prefix+'_link_speed']+(l[prefix+'_link_width']?' ×'+l[prefix+'_link_width']:''):'—'
}
function gpuPage(){
  if(!F.gpu?.length)return panel('GPU',note(meta.fast?.warn||'未检测到 NVIDIA GPU'))
  return F.gpu.map((g,i)=>panel('GPU '+i+' · '+g.name,[
    div('pair', [['核心利用率',g.util],['显存 · '+num(g.used)+' / '+num(g.total)+' MiB',ratio(g.used,g.total)]].map(([l,v])=>div('metric',note(l),strong(pct(v)),meter(v)))),
    facts([['温度',temp(g.temp)],['功耗 / 上限',fmt(g.power,' W')+' / '+fmt(g.limit,' W')],['风扇',finite(g.fan)?pct(g.fan):'N/A'],['易失不可纠正 ECC',g.ecc],
      ['驱动',g.driver],['PCI 地址',g.pci],['PCIe 协商',linkInfo(S.pciLinks?.[g.pci?.toLowerCase().replace(/^00000000:/,'0000:')])],['UUID',g.uuid]]),
    el('h3','','显存进程'),note(demo?'示例进程':'仅 NVIDIA 计算上下文，图形进程等占用不计入合计。'),
    table(['进程','PID','显存','显存占比'],(S.processes||[]).filter(p=>p.uuid===g.uuid).sort((a,b)=>b.used-a.used).map(p=>[p.name,p.pid,fmt(p.used,' MiB'),pct(ratio(p.used,g.total))]))
  ],badge(g.pstate||'未知','info')))
}
function hwTable(list) {
  return table(['芯片','传感器','读数','临界值'],list.map(x=>[join(x.chip,x.package),x.name,fmt(x.value,' '+x.unit,3),fmt(x.crit,' '+x.unit)]))
}
function cpuPage(){
  const cpus=I.cpus||[],m=memory(F.mem)
  return [panel(I.cpuName||'CPU',facts([['使用率',pct(R.cpu.use)],['I/O 等待',pct(R.cpu.wait)],['逻辑线程',cpus.length||null],['负载 · 1 / 5 / 15 分钟',F.load?.join(' / ')||'—']])),
    div('pair',[...new Set(cpus.map(c=>c.socket))].map(k=>{
      const list=cpus.filter(c=>c.socket===k).sort((a,b)=>a.id-b.id)
      return panel('CPU '+k,[
        facts([['核心 / 线程',new Set(list.map(c=>c.core)).size+' / '+list.length],['NUMA',[...new Set(list.map(c=>c.node))].join(', ')],['I/O 等待',pct(R.sockets[k]?.wait)],['封装温度',temp(S.hw?.find(x=>x.name==='Package id '+k)?.value??ip('CPU'+k+'_Temp'))]]),
        div('cores',list.map(c=>div('core',note('#'+c.id),strong(pct(R.cores['cpu'+c.id]?.use)),meter(R.cores['cpu'+c.id]?.use))))
      ],badge(pct(R.sockets[k]?.use),'info'))
    })),panel('系统内存',[meter(ratio(m.used,m.total)),facts([['总量',size(m.total*1024)],['已用',size(m.used*1024)],['可用',size(m.available*1024)],['缓存',size(F.mem?.Cached*1024)],['交换分区已用',size((F.mem?.SwapTotal-F.mem?.SwapFree)*1024)]])]),
    panel('硬件传感器 · hwmon',hwTable(S.hw||[]))]
}
const ioLabels=['设备','读取','写入','IOPS','平均读延时','平均写延时','忙碌率']
const ioRow=(name,v={})=>[name,speed(v.read),speed(v.write),num(v.iops),fmt(v.rlat,' ms',2),fmt(v.wlat,' ms',2),pct(v.busy)]
function cardTemp(h){
  if(demo)return temp(T.temperatures?.[h.pci])
  if(!hasHBA()||h.driver!=='mpt3sas')return !I.storcli||h.driver!=='mpt3sas'?'未提供':!I.helper?'未安装辅助程序':'需要管理员访问'
  if(meta.hba?.error)return '读取失败'
  return temp(T.temperatures?.[h.pci])
}
function negotiated(d){
  if(d.tran==='nvme')return linkInfo(S.pciLinks?.[d.pci])
  const smart=H.health?.[d.name]
  if(d.sata)return d.sata
  return smart?.sata&&smart.serial&&smart.serial.trim()===d.serial?.trim()?smart.sata:'—'
}
function healthTable(drives){
  return table(['设备','状态','温度','协商速率','5','188','197','198','199','介质错误','NVMe 寿命已用','严重警告'],drives.map(d=>{
    const item=H.health?.[d.name]||{}
    return [d.name,item.status,temp(item.temp),negotiated(d),...[5,188,197,198,199].map(k=>{
      const delta=base.smart[d.name]?.[k]
      return num(item.attrs?.[k])+(finite(delta)?' (+'+delta+')':'')
    }),item.media,pct(item.wear),item.warning]
  }))
}
function phyTable(ports){
  return table(['PHY','槽位','SAS 地址','链路','无效 DWORD','失去同步','重置异常','运行差异'],ports.map(p=>[
    p.name,S.slots?.find(x=>mappedPhys(x,[p]).length)?.id,p.addr,p.rate,...p.counts.map((n,i)=>{
      const d=base.delta[phyKey(p)]?.[i]
      return row(num(n),finite(d)?badge('+'+d,d?'bad':'good'):note('基线'))
    })
  ]))
}
function sasPage(){
  const slots=S.slots||[],phys=S.phys||[],drives=I.drives||[]
  const slot=slots.find(s=>slotKey(s)===selected)||slots.find(s=>s.disk)||slots[0]
  if(slot)selected=slotKey(slot)
  const disk=drives.find(d=>d.name===slot?.disk)
  const ports=slot?mappedPhys(slot,phys):[]
  const arrays=memberships(I,S).filter(r=>r.slot===slot)
  const side=slot&&splitChassis(slots)?(slot.id<12?'前面板':'未映射 SES'):null
  return [slotGrid(true),slot?panel(join(side,'槽位 '+slot.id,slot.disk||slot.element),[
    facts([['SES',join(slot.box,slot.element,slot.status)],['型号',disk?.model],['序列号',disk?.serial],['WWN',disk?.wwn],['SAS 地址',slot.sas],['关联 PHY',ports.map(x=>x.name).join(', ')||'映射未知']]),
      arrays.map(r=>btn([icon('disk'),join(r.array.name,r.array.level?.toUpperCase(),r.member.name,'角色 '+(r.member.role??'—'),r.member.state),icon('right')],()=>go('disk'),'link')),
      el('p','path',slot.path),ports.length?phyTable(ports):null,disk?healthTable([disk]):null
  ],badge(slotStatus(slot,base.lost.has(slotKey(slot))),slot.disk?'good':'warm')):null,
  ...(I.hbas||[]).map(h=>panel(join(h.board,h.host,h.driver),[
    facts([['PCI 地址',h.pci],['固件',h.fw],['PCIe 协商',linkInfo(S.pciLinks?.[h.pci]||h.link)],['PCIe 能力',linkInfo(h.link,'max')],['卡温 · ROC',cardTemp(h)]]),
    table(ioLabels.slice(0,-1),[ioRow('下挂磁盘合计',R.hbas[h.pci]).slice(0,-1)]),
    note('按同一 PCI 控制器下的整盘汇总，时延按请求数加权。'+drives.filter(d=>d.pci===h.pci).map(d=>d.name).join(' · '))
  ])),panel('扩展器与 PHY 计数',[
    ...(I.expanders||[]).map(x=>el('p','',join(x.vendor,x.model,x.rev,x.name,x.addr))),
    note('按 sysfs 端口路径关联槽位。累计值旁显示本轮增量，扩展器链路与盘端 SATA 协商分别读取。'),
    phyTable([...phys].sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true})))
  ]),events('sas')]
}
function events(k){
  return panel('本次会话事件',base.events.some(x=>x.page===k)?base.events.filter(e=>e.page===k).map(e=>el('p','',time(e.when)+' · '+e.message)):note('暂无新增事件'))
}
function diskPage(){
  const drives=I.drives||[],arrays=S.arrays||[]
  const raid=memberships(I,S)
  const {rear,internal}=driveLayout(S.slots||[])
  return [panel('物理磁盘 I/O',table(ioLabels,drives.map(d=>ioRow(d.name,R.drives[d.name])))),
    panel('逻辑阵列 I/O',[table(ioLabels,arrays.map(d=>ioRow(d.name,R.drives[d.name]))),note('以 Linux MD 内核状态为准，UDisks 成员映射可能不同。')]),
    ...arrays.map(a=>arrayCard(a,true)),
    panel('整盘清单',table(['设备','协商速率','所属阵列 / 成员','型号','序列号','WWN','接口','容量','十进制','位置 / 槽位','分区'],drives.map(d=>[
      d.name,negotiated(d),raid.filter(r=>r.drive===d).map(r=>join(r.array.name,r.member.name)).join(' / ')||'—',d.model,d.serial,d.wwn,d.tran,d.sizeLabel||size(d.size),fmt(d.size/1e9,' GB'),d===rear?'后面板 SATA':d===internal?'机箱内 M.2':S.slots?.find(s=>s.disk===d.name)?.id,I.partitions?.filter(p=>p.pkname===d.name).map(p=>p.name).join(', ')||'—']))),
    panel('文件系统与挂载',[
      table(['设备','挂载路径','格式','容量','已用','用户可用','保留','文件系统 UUID'],(I.mounts||[]).map(m=>[m.name,div('',m.paths.map(p=>div('',p.path+' · '+rw(p.ro)))),m.fs,size(m.size),size(m.used),size(m.free),size(m.size-m.used-m.free),m.uuid])),
      note('同设备和 UUID 的绑定挂载只计一次。1 GiB = 2³⁰ 字节，1 GB = 10⁹ 字节。用户可用空间不含保留量。')]),
    panel('SMART 健康',[healthTable(drives),note('5 / 188 / 197 / 198 / 199 为厂商原始值，括号内为增量。休眠或透传未经确认时跳过。')],btn('读取健康',()=>sample('smart',true))),events('disk')]
}
function netPage(){
  const list=S.interfaces||[]
  const network=items=>table(['接口','链路','PCI / 驱动','协商速率','接收','发送','接收占用','发送占用','错误 RX / TX','丢包 RX / TX','新增错误 / 丢包'],items.map(n=>{
    const v=R.nets[n.name]||{},a=F.nets?.[n.name]||[]
    return [n.name,badge(n.status||'未知',n.status==='up'?'good':'warm'),join(n.pci,n.driver),fmt(n.speed,' Mb/s'),speed(v.rx),speed(v.tx),fmt(v.rxPct,'%',4),fmt(v.txPct,'%',4),num(a[2])+' / '+num(a[3]),num(a[4])+' / '+num(a[5]),num(v.errors)+' / '+num(v.drops)]
  }))
  return [panel('物理接口',network(list.filter(n=>n.physical))),panel('虚拟网络',fold('网桥、隧道与虚拟接口 · '+list.filter(n=>!n.physical).length,network(list.filter(n=>!n.physical)),'virtual'))]
}
function ipmiPage(){
  const sensors=B.sensors||[],missing=sensors.filter(s=>s.value==null)
  const sensorTable=list=>table(['名称','读数','单位','状态','下不可恢复','下临界','下非临界','上非临界','上临界','上不可恢复'],
    list.map(s=>[s.name,s.value,s.unit,s.unit==='discrete'?s.status:badge(s.status,sensorAlert(s)?'bad':s.value==null?'warm':'good'),...s.limits]))
  return [panel('IPMI 传感器',[
    el('p','',join(meta.ipmi?.error,'上次成功 · '+(demo?'示例数据':time(meta.ipmi?.last)))),
    note('Margin 为距阈值的余量。离散事件保留十六进制原值。整机功率优先读取 Total_Power，ACPI 仅作备用。'),
    hwTable((S.hw||[]).filter(x=>x.unit==='W'||x.chip==='nvme'||x.chip?.startsWith('pch')))
  ],row(btn(autoIPMI?'改为手动':'恢复自动',()=>{autoIPMI=!autoIPMI;due.ipmi=0;render()}),btn('立即读取',()=>sample('ipmi',true)))),
  ...[['温度','degrees C'],['风扇','RPM'],['供电','Watts','Volts'],['离散事件','discrete'],['其他']].map(([title,...units])=>{
    const list=sensors.filter(s=>s.value!=null&&(units.length?units.includes(s.unit):!['degrees C','RPM','Watts','Volts','discrete'].includes(s.unit)))
    return list.length?panel(title,sensorTable(list),note(list.length+' 项')):null
  }),missing.length?panel('缺失读数',fold('na · '+missing.length+' 项',sensorTable(missing),'na')):null]
}
const pages={home:overview,cpu:cpuPage,gpu:gpuPage,disk:diskPage,ipmi:ipmiPage,sas:sasPage,net:netPage}
function render(){
  const old=$('nav .navlist')?.scrollLeft||0
  const scroll=[...document.querySelectorAll('main .scroll,main .notices')].map(e=>[e.scrollLeft,e.scrollTop])
  const focusable='button,select,summary'
  const focus=[...document.querySelectorAll(focusable)].indexOf(document.activeElement)
  toolbar()
  $('nav .navlist').scrollLeft=old
  const warnings=Object.entries(meta).filter(([k,m])=>k!=='ipmi'&&(m.error||m.warn))
  if(configError)warnings.push(['config',{error:'配置文件读取失败，已使用只读默认值'}])
  if(logStatus?.failed)warnings.push(['journal',{error:'日志写入失败，请检查挂载和权限'}])
  const banner=warnings.length?btn([icon('warning'),warnings.map(([k,m])=>(groups[k]||(k==='config'?'配置':'监控日志'))+' · '+(m.error||m.warn)+(m.error&&m.last?'（保留 '+time(m.last)+'）':'')).join('　'),icon('right')],showInfo,'banner'):null
  const main=$('main')
  main.replaceChildren(...[banner,...[pages[page]()].flat(Infinity)].filter(Boolean))
  document.querySelectorAll('main .scroll,main .notices').forEach((e,i)=>{if(scroll[i])e.scrollTo(...scroll[i])})
  if(focus>=0)document.querySelectorAll(focusable)[focus]?.focus({preventScroll:true})
  if($('#sources').open)updateInfo()
}
function schedule(){
  if(!rendering) {
    rendering=true
    requestAnimationFrame(()=>{rendering=false;render()})
  }
}
let elevated=false
function accessNote(){
  return window.preview?'SSH 账号无设备读取权限':I.helper===false?'未安装管理员辅助程序，使用普通权限':elevated?'请检查管理员采集程序':'请在 Cockpit 顶栏开启管理员访问'
}
function watchAccess(){
  if(!window.cockpit?.dbus)return
  const proxy=cockpit.dbus(null,{bus:'internal'}).proxy('cockpit.Superuser','/superuser')
  function changed(){
    const next=!!(proxy.valid&&proxy.Current&&proxy.Current!=='none'&&proxy.Current!=='init')
    if(next===elevated)return
    elevated=next
    for(const k of ['ipmi','smart','hba']){
      const job=jobs[k];delete jobs[k];job?.abort()
      delete meta[k];due[k]=0
    }
    B={};H={};T={};base.disks.clear();base.smart={};schedule();tick()
  }
  proxy.addEventListener('changed',changed)
  proxy.wait(changed)
}
async function collect(key,signal) {
  if(window.preview)return window.preview.sample(key,signal)
  if(!window.cockpit)throw Error('Cockpit API 不可用')
  const user=await cockpit.user()
  if(!user.home?.startsWith('/')||signal.aborted)throw Error('无法定位用户目录')
  const privileged=hasHelper()&&(key==='ipmi'||key==='smart'||key==='hba')
  const path=privileged?'/usr/local/libexec/hardware-monitor/health.py':user.home+'/.local/share/cockpit/hardware-monitor/collector.py'
  const proc=cockpit.spawn(['/usr/bin/python3','-I','-B',path,key],{superuser:privileged?'require':false,err:'message'})
  signal.addEventListener('abort',()=>proc.close('cancelled'),{once:true})
  const output=await proc
  const data=JSON.parse(output)
  if(privileged&&!data.privileged)throw Error('管理员通道不可用')
  if(!privileged&&key==='ipmi'&&data.errors?.some(e=>e.kind==='permission'))throw Error(accessNote())
  return data
}
function accept(k,d) {
  if(boot && d.boot && boot!==d.boot) {
    stop(k);prev=null;history=[];I={};S={};F={};B={};H={};T={};R=rates();meta={};due={}
  }
  boot=d.boot
  const changed=base.update(d,I)
  if(k==='inventory'){
    I=d
    if(demo&&F.previous)R=rates(F,F.previous,I,S)
    if(!demo&&!hasHBA())T={}
  }
  if(k==='state'){
    if(changed){
      if(S.devices){due.inventory=0;due.smart=0;H={};prev=null;R=rates()}
    }
    S=d
    if(demo&&F.previous)R=rates(F,F.previous,I,S)
  }
  if(k==='ipmi')B=d
  if(k==='smart')H=d
  if(k==='hba')T=d
  if(k==='fast'){
    F=d;R=rates(d,prev,I,S);prev=d
    const m=memory(F.mem),g=F.gpu?.[0]
    if(demo){
      history=d.history||[]
      R=rates(d,d.previous,I,S)
    }else history.push({t:d.sample_unix_ms,interval:period*1000,cpu:R.cpu.use,mem:ratio(m.used,m.total),gpu:g?.util,vram:ratio(g?.used,g?.total)})
    if(history.length>300)history.shift()
  }
}
const hidden=()=>document.hidden||!!window.cockpit?.hidden
async function record(group,sample,events=[]) {
  if(!logMount()||window.preview||!window.cockpit)return
  let timer
  const previous=logStatus?.failed
  try{
    const payload=JSON.stringify({group,sample,events,alerts:alertItems(),elapsed_ms:meta[group].ms,
      rates:group==='fast'&&sample?R:undefined,error:sample?undefined:(meta[group].error==='采集超时'?'timeout':'collection failed')})
    const user=await cockpit.user()
    if(!user.home?.startsWith('/'))throw Error()
    const writer=cockpit.spawn(['/usr/bin/python3','-I','-B',user.home+'/.local/share/cockpit/hardware-monitor/journal.py'],{superuser:false,err:'message'})
    timer=setTimeout(()=>writer.close('cancelled'),5000)
    writer.input(payload)
    const result=JSON.parse(await writer)
    if(!finite(result.size)||!finite(result.files))throw Error()
    logStatus={...result,last:Date.now(),failed:false}
  }catch{
    logStatus={failed:true}
  }finally{
    clearTimeout(timer)
    if(previous!==logStatus.failed)schedule()
    else if($('#sources').open)updateInfo()
  }
}
async function sample(k,manual=false) {
  if(!demo&&k==='hba'&&!hasHBA())return
  if(!window.preview&&elevated&&!I.drives&&jobs.inventory&&['smart','ipmi'].includes(k))return
  if(jobs[k]||hidden()||(!manual&&(paused||(k==='ipmi'&&!autoIPMI))))return
  const ctl=jobs[k]=new AbortController()
  const timer=setTimeout(()=>ctl.abort(),{fast:8000,state:12000,inventory:15000,hba:20000,smart:50000,ipmi:40000}[k])
  const old=meta[k]||{}
  const started=performance.now()
  try {
    const d=await collect(k,ctl.signal)
    if(jobs[k]!==ctl)return
    const err=d.errors?.map(x=>x.component+' · '+x.message).join('，')
    if(d.schema!==1||d.group!==k||d.source!==(demo?'fixture':'system')||!d[{fast:'cpu',state:'arrays',inventory:'drives',hba:'temperatures',smart:'health',ipmi:'sensors'}[k]])throw Error(err||'采集返回异常')
    const previousEvent=base.events[0]
    accept(k,d)
    meta[k]={last:d.sample_unix_ms,ms:d.duration_ms,warn:err}
    if(k==='smart'&&Object.values(d.health).some(x=>x.status==='权限不足'))meta[k].limited='部分或全部设备无权限'
    const stopAt=base.events.indexOf(previousEvent)
    void record(k,d,stopAt<0?base.events:base.events.slice(0,stopAt))
  } catch(e) {
    if(jobs[k]!==ctl)return
    meta[k]={...old,ms:Math.round(performance.now()-started),error:ctl.signal.aborted?'采集超时':window.preview||k==='ipmi'?e.message:'采集失败，请检查安装目录和权限'}
    if(k==='fast')prev=null
    void record(k,null)
  } finally {
    clearTimeout(timer)
    if(jobs[k]===ctl){
      delete jobs[k]
      const seconds={fast:period,state:8,inventory:120,hba:60,smart:300,ipmi:Math.min(300,Math.max(meta.ipmi?.error?120:45,(meta.ipmi?.ms||0)*.004))}[k]
      due[k]=demo?Infinity:Date.now()+Math.max(250,seconds*1000-(k==='fast'?performance.now()-started:0))
      schedule()
    }
  }
}
function stop(except) {
  for(const [k,ctl] of Object.entries(jobs))if(k!==except){delete jobs[k];ctl.abort()}
  prev=null
}
function tick(){
  if(!paused&&!hidden())for(const k of Object.keys(groups))if(!(due[k]>Date.now()))sample(k)
}
function restart(){due={};prev=null;base.ports.clear();base.disks.clear();base.delta={};base.smart={};tick()}
function refresh(){for(const k of Object.keys(groups))sample(k,true)}
function visibility(){if(hidden())stop();else if(!paused)restart()}
document.addEventListener('visibilitychange',visibility)
window.cockpit?.addEventListener('visibilitychange',visibility)
window.addEventListener('pagehide',()=>stop())
window.addEventListener('pageshow',event=>{if(event.persisted)visibility()})
render()
loadSettings().then(()=>{
  watchAccess()
  setInterval(tick,250)
  tick()
})

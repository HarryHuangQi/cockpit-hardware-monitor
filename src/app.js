import {setupAppearance,updateBrand,cycleMode,openAppearance} from './appearance.js'
import {tr,message,language,preference,selectLanguage} from './i18n.js'
import {icon,svg,gauge} from './icons.js'
import {finite,ratio,rates,memory,slotStatus,slotKey,phyKey,mappedPhys,degraded,sensorAlert,Baseline,memberships,validateProfile,sensorReading,minimum,controllerSlots,bayLayout} from './model.js'
const $=s=>document.querySelector(s)
const tabs={home:'总览',gpu:'GPU',cpu:'CPU / 内存',sas:'SAS / 背板',disk:'磁盘 / RAID',net:'网络',ipmi:'IPMI'}
const groups={fast:'快速指标',state:'硬件状态',inventory:'硬件清单',ipmi:'IPMI',smart:'SMART',hba:'存储控制器'}
const demo=window.preview?.demo, source=demo?'离线':window.preview?'SSH 实时':'Cockpit'
let page='home',period=2,range=300,paused=false,selected,autoIPMI=true
const reversed=new Set()
let I={},S={},F={},B={},H={},T={},R=rates(),prev,history=[],base=new Baseline()
let meta={},jobs={},due={},rendering=false,boot
const open=new Set()
let logStatus=null, settings=validateProfile({}),configError=false
const disabled=k=>settings.disabled.includes(k)||settings.nativeOnly&&['smart','ipmi','hba'].includes(k)
const hasHelper=()=>elevated&&I.helper===true
const hasHBA=()=>hasHelper()&&I.storcli&&I.hbas?.some(h=>['mpt3sas','mpt2sas','mpi3mr','megaraid_sas'].includes(h.driver))
const logMount=()=>typeof settings.logging?.mount==='string'?settings.logging.mount:null
async function loadSettings(){
  if(window.preview){settings=validateProfile(window.preview.settings||{});return}
  if(!window.cockpit?.file)return
  let file
  try{
    const {home}=await cockpit.user()
    file=cockpit.file(home+'/.config/hardware-monitor/config.json',{superuser:false})
    const text=await file.read()
    if(text){
      const config=JSON.parse(text)
      if(!config||typeof config!=='object'||Array.isArray(config))throw Error()
      settings=validateProfile(config)
    }
  }catch{configError=true}finally{file?.close()}
}
const num=(x,n=1)=>finite(x)?Number(x.toFixed(n)).toLocaleString(language,{maximumFractionDigits:n}):'—'
const fmt=(x,u='',n=1)=>finite(x)?num(x,n)+u:'—'
const pct=x=>fmt(x,'%')
const temp=x=>fmt(x,' °C')
const size=x=>finite(x)?(x>=2**40?fmt(x/2**40,' TiB',2):fmt(x/2**30,' GiB')):'—'
const speed=x=>finite(x)?(x>=1048576?fmt(x/1048576,' MiB/s',2):x>=1024?fmt(x/1024,' KiB/s'):fmt(x,' B/s')):'—'
const time=t=>t?new Date(t).toLocaleTimeString(language,{hourCycle:'h23'}):'—'
const reading=name=>sensorReading(name,settings,S.hw,B.sensors)
const ip=name=>reading(name).value
const rw=x=>x==null?tr('未知'):x?tr('只读'):tr('读写')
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
  const symbol=/告警|运行状态|Alerts/.test(title)?'info':/温度|IPMI|传感器|Temperature|sensors/i.test(title)?'ipmi':/背板|扩展|硬盘位置|Expanders|Drive bays/.test(title)?'sas':/磁盘|RAID|md\d|SMART|文件系统|Filesystem|Block device|Array I\/O/.test(title)?'disk':/CPU/.test(title)?'cpu':/GPU/.test(title)?'gpu':/网络|接口|networks|interfaces/.test(title)?'net':'chart'
  return el('section','panel '+cls,div('heading',el('h2','',icon(symbol),title),action),body)
}
function fold(title,body,id=title) {
  const d=el('details','',el('summary','',title),body)
  d.open=open.has(id)
  d.ontoggle=()=>{if(d.isConnected)d.open?open.add(id):open.delete(id)}
  return d
}
function table(labels,rows) {
  if(!rows.length)return div('empty',tr('暂无可用数据'))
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
function languagePicker(){
  const picker=el('select','language')
  picker.id='language'
  picker.setAttribute('aria-label',tr('界面语言'))
  picker.title=tr('界面语言')
  for(const [value,label] of [['auto',tr('跟随 Cockpit')],['zh','中文'],['en','English']]){
    const option=el('option','',label)
    option.value=value
    option.selected=preference===value
    picker.append(option)
  }
  picker.onchange=()=>{
    selectLanguage(picker.value)
    picker.replaceWith(languagePicker())
    render()
    $('#language').focus({preventScroll:true})
  }
  return picker
}
function toolbar(){
  document.documentElement.lang=language==='zh'?'zh-CN':'en'
  document.title=tr('硬件监控')
  $('nav').setAttribute('aria-label',tr('硬件分类'))
  $('#preferences').setAttribute('aria-label',tr('面板设置'))
  $('#sources button').textContent=tr('关闭')
  const controls=row(btn([icon(paused?'play':'pause'),paused?tr('继续'):tr('暂停')],()=>{
    paused=!paused;stop();if(!paused)restart();schedule()
  }),btn([icon('refresh'),tr('刷新')],()=>refresh()),choose([...new Set([1,2,5,10,30,period])].sort((a,b)=>a-b).map(n=>[n,n+tr(' 秒')]),period,n=>{
    period=n;due.fast=0
  },tr('快速采样间隔')),btn(tr('设置'),showSettings),btn(tr('外观'),openAppearance),btn(icon('theme'),cycleMode,'',tr('切换明暗主题')))
  const live=meta.fast
  const status=demo?tr('模拟数据'):paused?tr('已暂停'):live?.error?tr('连接异常'):live?.last?tr('采集中'):tr('正在连接')
  const info=btn([el('i','dot'),tr(source), ' · ',status,icon('info')],showInfo,'source '+(demo||paused?'warm':live?.error?'bad':''))
  if(!$('.mast')){
    $('#top').append(div('mast',row(setupAppearance({key:'hardware-monitor.appearance',defaultColor:'#1964cc'}),div('identity')),div('actions',div('sampling'),languagePicker())))
  }
  updateBrand()
  $('.identity').replaceChildren(el('h1','',I.host||'Cockpit',el('span','divider','/'),tr('硬件监控中心')),
    note(join(I.maker,I.model,I.board)||tr('服务器硬件监控')))
  $('.sampling').replaceChildren(...[info,demo?null:note(tr('更新 ')+time(live?.last)),controls].filter(Boolean))
  $('nav').replaceChildren(div('navlist',Object.entries(tabs).map(([k,label])=>btn([icon(k),tr(label)],()=>go(k),k===page?'active':''))))
}
function showSettings(){
  const dlg=$('#preferences'),fields={}
  const columns=el('input','')
  columns.type='number';columns.min=0;columns.max=32;columns.value=settings.columns
  const native=el('input','')
  native.type='checkbox';native.checked=settings.nativeOnly
  const panelText=el('textarea','')
  panelText.rows=5;panelText.spellcheck=false
  const options=el('textarea','')
  options.rows=5;options.spellcheck=false
  const format=panels=>'['+panels.map(p=>JSON.stringify(p)).join(',\n')+']'
  panelText.value=format(settings.panels)
  options.value=JSON.stringify({sensors:settings.sensors,interfaces:settings.interfaces,disabled:settings.disabled},null,2)
  const template=()=>{
    const slots=allSlots()
    panelText.value=format([...new Set(slots.map(s=>s.box))].map(box=>({
      name:box,box,slots:[...new Set(slots.filter(s=>s.box===box&&Number.isInteger(s.id)).map(s=>s.id))].sort((a,b)=>a-b)
    })).filter(p=>p.slots.length))
  }
  const feedback=el('p','warnText')
  feedback.setAttribute('role','alert')
  function apply(save){
    try{
      const advanced=JSON.parse(options.value)
      if(!advanced||Array.isArray(advanced)||typeof advanced!=='object'||Object.keys(advanced).some(k=>!['interfaces','sensors','disabled'].includes(k)))
        throw Error(tr('仅支持 sensors、interfaces、disabled'))
      const next=validateProfile({...advanced,panels:JSON.parse(panelText.value),columns:columns.valueAsNumber,nativeOnly:native.checked,
        intervals:Object.fromEntries(Object.entries(fields).map(([k,input])=>[k,input.valueAsNumber]))})
      if(save){
        const link=el('a','')
        link.href=URL.createObjectURL(new Blob([JSON.stringify(next,null,2)],{type:'application/json'}))
        link.download='config.json'
        link.click()
        setTimeout(()=>URL.revokeObjectURL(link.href),2000)
        return
      }
      stop();settings={...next,logging:settings.logging};period=next.intervals.fast
      B={};T={};H={};meta={};history=[];F={};S={};R=rates();selected=null;reversed.clear();base=new Baseline()
      dlg.close();render();restart()
    }catch(e){feedback.textContent=e instanceof SyntaxError?tr('JSON 格式有误，请检查括号和逗号。'):message(e.message)}
  }
  const intervalFields=Object.entries(groups).map(([k,label])=>{
    const input=fields[k]=el('input','')
    input.type='number';input.min=minimum[k];input.max=3600;input.value=k==='fast'?period:settings.intervals[k]
    return el('label','',tr(label),input)
  })
  const names=[...(S.hw||[]).map(h=>[h.pci,h.chip,h.name].filter(Boolean).join('/')),...(B.sensors||[]).map(s=>s.name)]
  $('#prefBody').replaceChildren(
    div('heading',el('h2','',tr('面板设置')),btn(tr('关闭'),()=>dlg.close())),
    row(el('label','',native,tr(' 仅系统接口')),note(tr('使用 procfs、sysfs 和 lsblk，停用厂商工具、SMART 与 IPMI。'))),
    el('h3','',tr('采样间隔（秒）')),div('intervals',intervalFields),
    div('foot',el('label','',tr('每行槽位数（0 自动） '),columns),btn(tr('按检测结果填入'),template)),
    note(tr('每组可设 name、box、columns 和 slots。按显示顺序填写槽号，或用 {"serial":"…"}、{"wwn":"…"} 指定设备。null 留空。')),
    el('label','',tr('背板分组'),panelText),
    el('label','',tr('传感器别名、网口和停用的采集组'),options),
    fold(tr('可用传感器与网口'),div('path',join((S.interfaces||[]).map(x=>x.name).join(', '),names.join(', '))),'sensorNames'),
    note(tr('应用仅影响当前页面。导出的配置可能含设备标识，请勿公开。日志配置单独保留，不随导出文件下载。')),
    feedback,row(btn(tr('应用'),()=>apply(false),'apply'),btn(tr('导出配置'),()=>apply(true))))
  dlg.showModal()
}
function showInfo(){
  updateInfo()
  $('#sources').showModal()
}
function updateInfo() {
  $('#info').replaceChildren(el('h2','',tr(source)+tr(' · 采集来源')),note(join(I.host,I.kernel,I.model,I.board)),
    table([tr('采集组'),tr('来源'),tr('上次成功'),tr('耗时'),tr('状态')],Object.keys(groups).map(k=>{
      const m=meta[k]||{}
      return [tr(groups[k]),{fast:settings.nativeOnly?'/proc':'/proc · nvidia-smi',state:settings.nativeOnly?'sysfs · MD':'sysfs · MD · nvidia-smi',inventory:'DMI · lsblk · statvfs',ipmi:'ipmitool',smart:'smartctl',hba:'StorCLI / PERC CLI'}[k],
        demo?tr('示例数据'):time(m.last),fmt(m.ms,' ms'),disabled(k)?tr('已停用'):message(m.error||m.warn||m.limited)||(k==='hba'&&!hasHBA()&&!demo?(hasHelper()?tr('无支持的控制器或工具'):tr(accessNote())):jobs[k]?tr('采集中'):m.last?tr('正常'):tr('等待'))]
    })),note(tr('快速指标每 ')+period+tr(' 秒，硬件状态每 ')+settings.intervals.state+tr(' 秒，其他采样间隔可在设置里调整。')),
    window.preview||settings.nativeOnly?null:note(hasHelper()?tr('管理员访问已启用。IPMI、SMART 和控制器明细使用独立只读程序。'):tr(accessNote())),
    window.preview?null:!logMount()?note(tr('监控日志未启用')):div('',strong(tr('监控日志')),div('path',logMount()+'/hardware-monitor-logs/monitor.jsonl'),
        note(logStatus?.failed?tr('写入失败，请检查挂载和目录权限'):logStatus?
          tr('已写入 ')+time(logStatus.last)+tr(' · 当前文件 ')+fmt(logStatus.size/1e6,' / 500 MB',3)+' · '+logStatus.files+tr(' / 10 个文件'):tr('等待首次写入'))),
    div('sub',Object.entries(I.tools||{}).map(([k,v])=>badge(k+' '+(v?tr('可用'):tr('未安装')),v?'good':'warm'))))
}
function go(k){page=k;render();window.scrollTo(0,0)}
function chart() {
  const end=history.at(-1)?.t||0
  const points=history.filter(h=>h.t>=end-range*1000)
  const start=Math.min(points[0]?.t??end,end-10000)
  const keys=[['cpu','CPU'],['mem',tr('内存')],['gpu','GPU'],['vram',tr('显存')]]
  const graph=svg('svg',{viewBox:'0 0 680 176',preserveAspectRatio:'none',class:'plot','aria-label':tr('当前会话负载百分比')})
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
  return panel(tr('负载趋势'),[legend,div('graph',graph,inspect),div('axis',end? [start,(start+end)/2,end].map(t=>note(time(t))):[tr('等待首轮采集')])],
    choose([[60,tr('近 1 分钟')],[300,tr('近 5 分钟')],[600,tr('近 10 分钟')]],range,n=>{range=n;render()},tr('曲线范围')))
}
function alertItems(){
  const issues=[]
  const add=(title,detail,k,kind='warn')=>issues.push({title,detail,k,kind})
  for(const a of S.arrays||[]) if(degraded(a))add(a.name+tr(' 阵列降级'),a.flags,'disk')
  for(const s of S.slots||[]) if(base.lost.has(slotKey(s))||/critical|noncritical|unrecoverable/i.test(s.status)||slotStatus(s,false).startsWith('SES')) add(tr('槽 ')+s.id,tr(slotStatus(s,true))+' · '+s.status,'sas')
  for(const x of B.sensors||[]) if(sensorAlert(x))add(x.name+tr(' 超出阈值'),x.value+' '+x.unit,'ipmi')
  for(const x of S.hw||[]) if(finite(x.crit)&&finite(x.value)&&x.value>=x.crit)add(x.name+tr(' 达到临界值'),temp(x.value),'cpu')
  for(const [d,s] of Object.entries(H.health||{})) if(s.status==='健康告警')add(d+tr(' SMART 告警'),tr('检查磁盘健康报告'),'disk')
  for(const g of F.gpu||[]) if(ratio(g.used,g.total)>=90)add(tr('显存占用 ')+pct(ratio(g.used,g.total)),g.name+tr(' · 核心 ')+pct(g.util),'gpu','info')
  for(const [pci,card] of Object.entries(T.controllers||{})){
    for(const v of card.volumes)if(volumeBad(v.state))add('VD '+v.id+' · '+v.state,join(pci,v.level,v.name),'disk')
    for(const d of card.disks)if(diskBad(d.state))add('PD '+d.id+' · '+d.state,join(pci,d.model),'disk')
  }
  if(meta.ipmi?.error)add(tr('IPMI 不可用'),message(meta.ipmi.error)+(meta.ipmi.last?tr(' · 保留 ')+time(meta.ipmi.last):''),'ipmi','info')
  if(Object.values(H.health||{}).some(d=>d.status==='权限不足'))add(tr('SMART 权限不足'),tr(accessNote()),'disk','info')
  return issues
}
function alerts(){
  const items=alertItems()
  const critical=items.filter(x=>x.kind==='warn').length
  for(const e of base.events)items.push({title:message(e.message),detail:time(e.when)+tr(' · 本次会话'),k:e.page,kind:'warn'})
  const issues=items.map(({title,detail,k,kind})=>btn([icon(kind==='warn'?'warning':'info'),div('',strong(title),note(detail)),icon('right')],()=>go(k),'notice '+kind))
  if(!issues.length)issues.push(div('empty',S.arrays?tr('当前可读项暂无告警'):tr('等待硬件状态')))
  return panel(tr('告警与提示'),div('notices',issues),badge(critical?quantity(critical,' 项告警'):S.arrays?tr('可读项无活动告警'):tr('状态未知'),critical?'bad':S.arrays?'good':'warm'))
}
const allSlots=()=>[...(S.slots||[]),...controllerSlots(T.controllers)]
const layout=()=>bayLayout(allSlots(),I.drives||[],settings)
const volumeBad=s=>/^(dgrd|pdgd|ofln|offline|degraded|failed|partially degraded)$/i.test(s||'')
const diskBad=s=>/^(ubad|failed|offln|ofln|offline|msng|missing|bad|fail)$/i.test(s||'')
const hardwareCards=()=>[...new Set([...(I.hbas||[]).filter(h=>h.raid).map(h=>h.pci),...Object.keys(T.controllers||{})])]
function hardwarePanels(detail=false){
  return hardwareCards().map(addr=>{
    const card=T.controllers?.[addr],host=I.hbas?.find(h=>h.pci===addr)
    const os=(I.drives||[]).filter(d=>d.pci===addr)
    const title=join(tr('RAID 控制器'),card?.model||host?.board||host?.driver,addr)
    if(!card)return panel(title,[
      note(tr('内核可见设备 · ')+(os.map(d=>join(d.name,d.raidLevel)).join(' / ')||'—')),
      note(tr('控制器未提供阵列明细，无法确认成员盘。'))
    ])
    const members=v=>card.disks.filter(d=>d.group===v.group&&!/^(ghs|dhs|jbod|ugood|ubad)$/i.test(d.state))
    const id=d=>d.slot==null?'PD '+(d.id??'?'):d.enclosure+':'+d.slot
    return panel(title,[
      table([tr('虚拟盘'),tr('级别'),tr('状态'),tr('容量'),tr('磁盘组'),tr('组内盘位')],card.volumes.map(v=>[
        join('VD '+v.id,v.name),v.level,badge(v.state||'—',volumeBad(v.state)?'bad':/^opt(l|imal)$/i.test(v.state)?'good':'warm'),
        v.size,'DG '+v.group,members(v).map(id).join(' / ')||'—'
      ])),
      detail?table([tr('机箱:槽位'),tr('设备号'),tr('状态'),tr('磁盘组'),tr('接口'),tr('型号'),tr('容量')],card.disks.map(d=>[
        id(d),d.id,d.state,d.group,d.bus,d.model,d.size])):btn(tr('物理盘清单'),()=>go('disk'),'link'),
      detail?note(tr('同组虚拟盘可共用物理盘。热备、未配置和直通盘单独列出。')):null
    ])
  })
}
function slotGrid(detail=false){
  const {panels,extras}=layout(),raid=memberships(I,S)
  function side({name,columns,items},index){
    const key=name+'/'+index
    if(reversed.has(key))items.reverse()
    const flip=()=>{if(reversed.has(key))reversed.delete(key);else reversed.add(key);render()}
    const grid=div('slots',items.map(s=>{
      if(s.unknown)return div('slot vacant',note(String(s.id)),strong(tr('未映射')))
      const state=s.physical?s.physical.state||tr('未知'):slotStatus(s,base.lost.has(slotKey(s)))
      const label=s.physical?(s.physical.group==null?'':'DG '+s.physical.group):
        [...new Set(raid.filter(r=>r.slot===s||s.manual&&r.drive?.name===s.disk).map(r=>r.array.name))].join(' / ')
      const style=s.physical?(diskBad(state)?'fault':/^onln|^online/i.test(state)?'online':'vacant'):
        state==='在线'?'online':state==='空槽'?'vacant':'fault'
      const click=()=>{
        if(s.manual){go('disk');return}
        selected=slotKey(s)
        if(detail)render();else go('sas')
      }
      return btn([row(el('i','led'),String(s.id??'?').padStart(2,'0')),div('vents'),
        div('bayTitle',strong(s.disk||(state==='空槽'?tr('空槽'):state==='原在线盘消失'?tr('消失'):tr('未知'))),label?badge(label,'info'):null),
        s.physical?note(state):null],click,
        'slot '+style+(detail&&selected===slotKey(s)?' picked':''),join(name,tr('槽 ')+s.id,tr(state),s.disk,label))
    }))
    if(columns){
      grid.style.gridTemplateColumns='repeat('+columns+',minmax(76px,1fr))'
    }
    return div('bays',div('foot',strong(name),note(items.filter(s=>s.disk).length+' / '+items.length+tr(' 已识别'))),
      div('scroll',grid),detail?btn((reversed.has(key)?tr('还原')+(language==='en'?' ':''):tr('反转'))+name,flip,'link'):null)
  }
  return panel(tr('硬盘位置'),[
    panels.map(side),
    !panels.length?note(tr('没有可读的槽位映射。可在设置里按序列号或 WWN 指定位置。')):null,
    extras.map(d=>btn([strong(d.name),note(d.model),note(join(d.tran,d.sizeLabel||size(d.size),negotiated(d))),
      strong(temp(H.health?.[d.name]?.temp)),icon('right')],()=>go('disk'),'extraDrive'))
  ],detail?btn(tr('布局设置'),showSettings,'link'):btn([tr('查看背板'),icon('right')],()=>go('sas'),'link'))
}
function arrayCard(a,detail=false) {
  const mount=I.mounts?.find(x=>x.name===a.name)
  const ok=!degraded(a)&&a.degraded===0&&a.flags?.includes('U')&&a.members?.length&&a.members.every(m=>m.state?.includes('in_sync'))
  const percent=ratio(mount?.used,mount?.size)
  return panel(join(a.name,a.level?.toUpperCase()),[
    row(strong(a.flags),note(a.action==='idle'?tr('空闲 · 无同步任务'):join(a.action,a.progress)),note(tr('降级 ')+(a.degraded??'—'))),
      div('members',memberships(I,S).filter(r=>r.array===a).map(({member:m,drive,slot})=>{
        const title=join(slot?tr('槽 ')+slot.id:null,drive?.name||tr('整盘待核对'),m.name!==drive?.name?m.name:null)
        const content=[div('memberHeading',strong(title),badge(m.state??tr('未知'),m.state==='in_sync'?'good':'warm')),
          note(join(drive?.model,drive?.serial?'SN '+drive.serial:null,tr('角色 ')+(m.role??'—'),detail?tr('错误 ')+(m.errors??'—'):null))]
        return slot?btn(content,()=>{selected=slotKey(slot);go('sas')},'member'):div('member',content)
      })),
    detail?facts([[tr('阵列 UUID'),a.uuid],[tr('元数据'),a.metadata],[tr('内核状态'),a.state],[tr('阵列访问'),rw(a.ro)],[tr('逻辑容量'),size(a.size*512)],[tr('同步进度'),a.progress]]):null,
    mount?div('mount',div('foot',note(mount.paths.map(p=>p.path+' · '+rw(p.ro)).join(' / ')),strong(pct(percent))),meter(percent),note(tr('已用 ')+size(mount.used)+' / '+size(mount.size))):note(tr('未发现对应挂载')),
    !detail?btn([tr('磁盘详情'),icon('right')],()=>go('disk'),'link'):null],
    badge(a.state==='inactive'?tr('未激活'):ok?tr('成员在线'):degraded(a)?tr('阵列降级'):tr('待核对'),ok?'good':degraded(a)?'bad':'warm'))
}
function quantity(n,unit){
  const suffix=tr(unit)
  return n+(language==='en'&&n===1?suffix.slice(0,-1):suffix)
}
function overview() {
  const m=memory(F.mem),g=F.gpu?.[0]||{},mem=ratio(m.used,m.total),vram=ratio(g.used,g.total)
  const power=reading('Total_Power'),watts=power.value
  const delta=finite(ip('Outlet_Temp'))&&finite(ip('Inlet_Temp'))?ip('Outlet_Temp')-ip('Inlet_Temp'):null
  const packages=S.hw?.filter(x=>x.name.startsWith('Package'))||[]
  return [
    div('cards',card(tr('CPU 使用率'),'cpu',num(R.cpu.use),'%',I.cpus?quantity(new Set(I.cpus.map(c=>c.socket)).size,' 路')+' · '+quantity(I.cpus.length,' 线程'):tr('等待拓扑'),'cpu','blue',R.cpu.use),
      card(tr('内存使用率'),'mem',num(mem),'%',size(m.used*1024)+' / '+size(m.total*1024),'cpu','teal',mem),
      card(tr('GPU 利用率'),'gpu',num(g.util),'%',join(tr('显存 ')+pct(vram),temp(g.temp)),'gpu','purple',g.util),
      card(tr('整机功率'),'power',num(watts),'W',power.source||tr('无可用来源'),'ipmi','orange'),
      card(tr('进出风温差'),'air',num(delta),'°C',finite(delta)?temp(ip('Inlet_Temp'))+' → '+temp(ip('Outlet_Temp')):tr('温度数据不足'),'ipmi','cyan')),
    div('split',chart(),alerts()),
    div('split',slotGrid(),div('arrayStack',...(S.arrays||[]).map(a=>arrayCard(a)),...hardwarePanels(),!S.arrays?.length&&!hardwareCards().length?panel(tr('磁盘 / RAID'),note(tr('未检测到 Linux MD 或 RAID 控制器'))):null)),
    (packages.length||I.hbas?.length||F.gpu?.length||S.hw?.some(x=>x.chip==='nvme'))?panel(tr('温度速览'),facts([...packages.map(p=>[p.name,temp(p.value)]),...(F.gpu||[]).map((x,i)=>['GPU '+i,temp(x.temp)]),...(I.hbas||[]).map(h=>[h.board||h.driver||tr('存储控制器'),cardTemp(h)]),...(S.hw||[]).filter(x=>x.chip==='nvme'||x.chip?.startsWith('pch')).map(x=>[join(x.chip,x.name),temp(x.value)])])):null
  ]
}
function linkInfo(l={},prefix='current'){
  return l?.[prefix+'_link_speed']?l[prefix+'_link_speed']+(l[prefix+'_link_width']?' ×'+l[prefix+'_link_width']:''):'—'
}
function gpuPage(){
  if(!F.gpu?.length)return panel('GPU',note(settings.nativeOnly?tr('仅系统接口模式已停用 nvidia-smi'):message(meta.fast?.warn)||tr('未检测到 NVIDIA GPU')))
  return F.gpu.map((g,i)=>panel('GPU '+i+' · '+g.name,[
    div('pair', [[tr('核心利用率'),g.util],[tr('显存 · ')+num(g.used)+' / '+num(g.total)+' MiB',ratio(g.used,g.total)]].map(([l,v])=>div('metric',note(l),strong(pct(v)),meter(v)))),
    facts([[tr('温度'),temp(g.temp)],[tr('功耗 / 上限'),fmt(g.power,' W')+' / '+fmt(g.limit,' W')],[tr('风扇'),finite(g.fan)?pct(g.fan):'N/A'],[tr('易失不可纠正 ECC'),g.ecc],
      [tr('驱动'),g.driver],[tr('PCI 地址'),g.pci],[tr('PCIe 协商'),linkInfo(S.pciLinks?.[g.pci?.toLowerCase().replace(/^00000000:/,'0000:')])],['UUID',g.uuid]]),
    el('h3','',tr('显存进程')),note(demo?tr('示例进程'):tr('仅 NVIDIA 计算上下文，图形进程等占用不计入合计。')),
    table([tr('进程'),'PID',tr('显存'),tr('显存占比')],(S.processes||[]).filter(p=>p.uuid===g.uuid).sort((a,b)=>b.used-a.used).map(p=>[p.name,p.pid,fmt(p.used,' MiB'),pct(ratio(p.used,g.total))]))
  ],badge(g.pstate||tr('未知'),'info')))
}
function hwTable(list) {
  return table([tr('芯片'),tr('传感器'),tr('读数'),tr('临界值')],list.map(x=>[join(x.chip,x.package),x.name,fmt(x.value,' '+x.unit,3),fmt(x.crit,' '+x.unit)]))
}
function cpuPage(){
  const cpus=I.cpus||[],m=memory(F.mem)
  return [panel(I.cpuName||'CPU',facts([[tr('使用率'),pct(R.cpu.use)],[tr('I/O 等待'),pct(R.cpu.wait)],[tr('逻辑线程'),cpus.length||null],[tr('负载 · 1 / 5 / 15 分钟'),F.load?.join(' / ')||'—']])),
    div('pair',[...new Set(cpus.map(c=>c.socket))].map(k=>{
      const list=cpus.filter(c=>c.socket===k).sort((a,b)=>a.id-b.id)
      return panel('CPU '+k,[
        facts([[tr('核心 / 线程'),new Set(list.map(c=>c.core)).size+' / '+list.length],['NUMA',[...new Set(list.map(c=>c.node))].join(', ')],[tr('I/O 等待'),pct(R.sockets[k]?.wait)],[tr('封装温度'),temp(settings.sensors['CPU'+k+'_Temp']?ip('CPU'+k+'_Temp'):S.hw?.find(x=>x.name==='Package id '+k)?.value??ip('CPU'+k+'_Temp'))]]),
        div('cores',list.map(c=>div('core',note('#'+c.id),strong(pct(R.cores['cpu'+c.id]?.use)),meter(R.cores['cpu'+c.id]?.use))))
      ],badge(pct(R.sockets[k]?.use),'info'))
    })),panel(tr('系统内存'),[meter(ratio(m.used,m.total)),facts([[tr('总量'),size(m.total*1024)],[tr('已用'),size(m.used*1024)],[tr('可用'),size(m.available*1024)],[tr('缓存'),size(F.mem?.Cached*1024)],[tr('交换分区已用'),size((F.mem?.SwapTotal-F.mem?.SwapFree)*1024)]])]),
    panel(tr('硬件传感器 · hwmon'),hwTable(S.hw||[]))]
}
const ioLabels=()=>[tr('设备'),tr('读取'),tr('写入'),'IOPS',tr('平均读延时'),tr('平均写延时'),tr('忙碌率')]
const ioRow=(name,v={})=>[name,speed(v.read),speed(v.write),num(v.iops),fmt(v.rlat,' ms',2),fmt(v.wlat,' ms',2),pct(v.busy)]
function cardTemp(h){
  const key='Controller/'+h.pci
  if(settings.sensors[key])return temp(ip(key))
  const native=(S.hw||[]).filter(x=>x.pci===h.pci&&x.unit==='°C'&&finite(x.value))
  if(native.length===1)return temp(native[0].value)+' · hwmon'
  if(demo)return temp(T.temperatures?.[h.pci])
  if(disabled('hba')||!I.storcli)return tr('未提供')
  if(!hasHelper())return !I.helper?tr('未安装辅助程序'):tr('需要管理员访问')
  if(meta.hba?.error)return tr('读取失败')
  return temp(T.temperatures?.[h.pci])
}
function negotiated(d){
  if(d.tran==='nvme')return linkInfo(S.pciLinks?.[d.pci])
  const smart=H.health?.[d.name]
  if(d.sata)return d.sata
  return smart?.sata&&smart.serial&&smart.serial.trim()===d.serial?.trim()?smart.sata:'—'
}
function healthTable(drives){
  return table([tr('设备'),tr('状态'),tr('温度'),tr('协商速率'),'5','188','197','198','199',tr('介质错误'),tr('NVMe 寿命已用'),tr('严重警告')],drives.map(d=>{
    const item=H.health?.[d.name]||{}
    return [d.name,tr(item.status),temp(item.temp),negotiated(d),...[5,188,197,198,199].map(k=>{
      const delta=base.smart[d.name]?.[k]
      return num(item.attrs?.[k])+(finite(delta)?' (+'+delta+')':'')
    }),item.media,pct(item.wear),item.warning]
  }))
}
function phyTable(ports){
  return table(['PHY',tr('槽位'),tr('SAS 地址'),tr('链路'),tr('无效 DWORD'),tr('失去同步'),tr('重置异常'),tr('运行差异')],ports.map(p=>[
    p.name,S.slots?.find(x=>mappedPhys(x,[p]).length)?.id,p.addr,p.rate,...p.counts.map((n,i)=>{
      const d=base.delta[phyKey(p)]?.[i]
      return row(num(n),finite(d)?badge('+'+d,d?'bad':'good'):note(tr('基线')))
    })
  ]))
}
function sasPage(){
  const slots=allSlots(),phys=S.phys||[],drives=I.drives||[]
  const slot=slots.find(s=>slotKey(s)===selected)||slots.find(s=>s.disk)||slots[0]
  if(slot)selected=slotKey(slot)
  const disk=drives.find(d=>d.name===slot?.disk)
  const ports=slot?mappedPhys(slot,phys):[]
  const arrays=memberships(I,S).filter(r=>r.slot===slot)
  const side=slot?.box
  return [slotGrid(true),slot?.physical?panel(join(side,tr('槽位 ')+slot.id,slot.disk),
    facts([[tr('型号'),slot.physical.model],[tr('状态'),slot.status],[tr('磁盘组'),slot.physical.group],[tr('容量'),slot.physical.size],[tr('接口'),slot.physical.bus]])):
    slot?panel(join(side,tr('槽位 ')+slot.id,slot.disk||slot.element),[
    facts([['SES',join(slot.box,slot.element,slot.status)],[tr('型号'),disk?.model],[tr('序列号'),disk?.serial],['WWN',disk?.wwn],[tr('SAS 地址'),slot.sas],[tr('关联 PHY'),ports.map(x=>x.name).join(', ')||tr('映射未知')]]),
      arrays.map(r=>btn([icon('disk'),join(r.array.name,r.array.level?.toUpperCase(),r.member.name,tr('角色 ')+(r.member.role??'—'),r.member.state),icon('right')],()=>go('disk'),'link')),
      el('p','path',slot.path),ports.length?phyTable(ports):null,disk?healthTable([disk]):null
  ],badge(tr(slotStatus(slot,base.lost.has(slotKey(slot)))),slot.disk?'good':'warm')):null,
  ...(I.hbas||[]).map(h=>panel(join(h.board,h.host,h.driver),[
    facts([[tr('PCI 地址'),h.pci],[tr('固件'),h.fw],[tr('PCIe 协商'),linkInfo(S.pciLinks?.[h.pci]||h.link)],[tr('PCIe 能力'),linkInfo(h.link,'max')],[tr('卡温'),cardTemp(h)]]),
    table(ioLabels().slice(0,-1),[ioRow(tr('系统块设备合计'),R.hbas[h.pci]).slice(0,-1)]),
    note(tr('按同一 PCI 控制器下的整盘汇总，时延按请求数加权。')+drives.filter(d=>d.pci===h.pci).map(d=>d.name).join(' · '))
  ])),panel(tr('扩展器与 PHY 计数'),[
    ...(I.expanders||[]).map(x=>el('p','',join(x.vendor,x.model,x.rev,x.name,x.addr))),
    note(tr('按 sysfs 端口路径关联槽位。累计值旁显示本轮增量，扩展器链路与盘端 SATA 协商分别读取。')),
    phyTable([...phys].sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true})))
  ]),events('sas')]
}
function events(k){
  return panel(tr('本次会话事件'),base.events.some(x=>x.page===k)?base.events.filter(e=>e.page===k).map(e=>el('p','',time(e.when)+' · '+message(e.message))):note(tr('暂无新增事件')))
}
function diskPage(){
  const drives=I.drives||[],arrays=S.arrays||[]
  const raid=memberships(I,S)
  const {placements}=layout()
  return [...hardwarePanels(true),panel(tr('系统块设备 I/O'),table(ioLabels(),drives.map(d=>ioRow(d.name,R.drives[d.name])))),
    panel(tr('逻辑阵列 I/O'),[table(ioLabels(),arrays.map(d=>ioRow(d.name,R.drives[d.name]))),note(tr('以 Linux MD 内核状态为准，UDisks 成员映射可能不同。'))]),
    ...arrays.map(a=>arrayCard(a,true)),
    panel(tr('块设备清单'),table([tr('设备'),tr('来源 / RAID 级别'),tr('协商速率'),tr('所属阵列 / 成员'),tr('型号'),tr('序列号'),'WWN',tr('接口'),tr('容量'),tr('十进制'),tr('位置 / 槽位'),tr('分区')],drives.map(d=>[
      d.name,d.raidLevel||(hardwareCards().includes(d.pci)?tr('RAID 控制器 · 类型未核实'):d.tran),negotiated(d),raid.filter(r=>r.drive===d).map(r=>join(r.array.name,r.member.name)).join(' / ')||'—',d.model,d.serial,d.wwn,d.tran,d.sizeLabel||size(d.size),fmt(d.size/1e9,' GB'),placements.get(d.name),I.partitions?.filter(p=>p.pkname===d.name).map(p=>p.name).join(', ')||'—']))),
    panel(tr('文件系统与挂载'),[
      table([tr('设备'),tr('挂载路径'),tr('格式'),tr('容量'),tr('已用'),tr('用户可用'),tr('保留'),tr('文件系统 UUID')],(I.mounts||[]).map(m=>[m.name,div('',m.paths.map(p=>div('',p.path+' · '+rw(p.ro)))),m.fs,size(m.size),size(m.used),size(m.free),size(m.size-m.used-m.free),m.uuid])),
      note(tr('同设备和 UUID 的绑定挂载只计一次。1 GiB = 2³⁰ 字节，1 GB = 10⁹ 字节。用户可用空间不含保留量。'))]),
    panel(tr('SMART 健康'),[healthTable(drives),note(tr('5 / 188 / 197 / 198 / 199 为厂商原始值，括号内为增量。休眠或透传未经确认时跳过。'))],disabled('smart')?note(tr('已停用')):btn(tr('读取健康'),()=>sample('smart',true))),events('disk')]
}
function netPage(){
  const list=(S.interfaces||[]).filter(x=>!settings.interfaces.length||settings.interfaces.includes(x.name))
  const network=items=>table([tr('接口'),tr('链路'),tr('PCI / 驱动'),tr('协商速率'),tr('接收'),tr('发送'),tr('接收占用'),tr('发送占用'),tr('错误 RX / TX'),tr('丢包 RX / TX'),tr('新增错误 / 丢包')],items.map(n=>{
    const v=R.nets[n.name]||{},a=F.nets?.[n.name]||[]
    return [n.name,badge(n.status||tr('未知'),n.status==='up'?'good':'warm'),join(n.pci,n.driver),fmt(n.speed,' Mb/s'),speed(v.rx),speed(v.tx),fmt(v.rxPct,'%',4),fmt(v.txPct,'%',4),num(a[2])+' / '+num(a[3]),num(a[4])+' / '+num(a[5]),num(v.errors)+' / '+num(v.drops)]
  }))
  return [panel(tr('物理接口'),network(list.filter(n=>n.physical))),panel(tr('虚拟网络'),fold(tr('网桥、隧道与虚拟接口 · ')+list.filter(n=>!n.physical).length,network(list.filter(n=>!n.physical)),'virtual'))]
}
function ipmiPage(){
  if(disabled('ipmi'))return panel(tr('硬件传感器 · hwmon'),hwTable(S.hw||[]),note(tr('IPMI 已停用')))
  const sensors=B.sensors||[],missing=sensors.filter(s=>s.value==null)
  const sensorTable=list=>table([tr('名称'),tr('读数'),tr('单位'),tr('状态'),tr('下不可恢复'),tr('下临界'),tr('下非临界'),tr('上非临界'),tr('上临界'),tr('上不可恢复')],
    list.map(s=>[s.name,s.value,s.unit,s.unit==='discrete'?s.status:badge(s.status,sensorAlert(s)?'bad':s.value==null?'warm':'good'),...s.limits]))
  return [panel(tr('IPMI 传感器'),[
    el('p','',join(message(meta.ipmi?.error),tr('上次成功 · ')+(demo?tr('示例数据'):time(meta.ipmi?.last)))),
    note(tr('Margin 为距阈值的余量。离散事件保留十六进制原值。整机功率优先读取匹配的 hwmon 传感器。')),
    hwTable((S.hw||[]).filter(x=>x.unit==='W'||x.chip==='nvme'||x.chip?.startsWith('pch')))
  ],row(btn(autoIPMI?tr('改为手动'):tr('恢复自动'),()=>{autoIPMI=!autoIPMI;due.ipmi=0;render()}),btn(tr('立即读取'),()=>sample('ipmi',true)))),
  ...[[tr('温度'),'degrees C'],[tr('风扇'),'RPM'],[tr('供电'),'Watts','Volts'],[tr('离散事件'),'discrete'],[tr('其他')]].map(([title,...units])=>{
    const list=sensors.filter(s=>s.value!=null&&(units.length?units.includes(s.unit):!['degrees C','RPM','Watts','Volts','discrete'].includes(s.unit)))
    return list.length?panel(title,sensorTable(list),note(quantity(list.length,' 项'))):null
  }),missing.length?panel(tr('缺失读数'),fold('na · '+quantity(missing.length,' 项'),sensorTable(missing),'na')):null]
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
  if(configError)warnings.push(['config',{error:tr('配置文件读取失败，已使用只读默认值')}])
  if(logStatus?.failed)warnings.push(['journal',{error:tr('日志写入失败，请检查挂载和权限')}])
  const banner=warnings.length?btn([icon('warning'),warnings.map(([k,m])=>(tr(groups[k])||(k==='config'?tr('配置'):tr('监控日志')))+' · ' +message(m.error||m.warn)+(m.error&&m.last?tr('（保留 ')+time(m.last)+tr('）'):'')).join('　'),icon('right')],showInfo,'banner'):null
  const main=$('main')
  main.replaceChildren(...[banner,...[pages[page]()].flat(Infinity)].filter(Boolean))
  document.querySelectorAll('main .scroll,main .notices').forEach((e,i)=>{if(scroll[i])e.scrollTo(...scroll[i])})
  if(focus>=0&&!$('#preferences').open&&!$('#appearance').open)document.querySelectorAll(focusable)[focus]?.focus({preventScroll:true})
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
  const native=settings.nativeOnly&&['fast','state'].includes(key)
  if(window.preview)return window.preview.sample(key,signal,native)
  if(!window.cockpit)throw Error('Cockpit API 不可用')
  const user=await cockpit.user()
  if(!user.home?.startsWith('/')||signal.aborted)throw Error('无法定位用户目录')
  const privileged=hasHelper()&&(key==='ipmi'||key==='smart'||key==='hba')
  const path=privileged?'/usr/local/libexec/hardware-monitor/health.py':user.home+'/.local/share/cockpit/hardware-monitor/collector.py'
  const proc=cockpit.spawn(['/usr/bin/python3','-I','-B',path,key,...(native?['--native']:[])],{superuser:privileged?'require':false,err:'message'})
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
  if(disabled(k))return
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
    if(k==='hba')T={}
    void record(k,null)
  } finally {
    clearTimeout(timer)
    if(jobs[k]===ctl){
      delete jobs[k]
      const seconds=k==='fast'?period:k==='ipmi'?Math.max(settings.intervals.ipmi,meta.ipmi?.error?120:0,(meta.ipmi?.ms||0)*.004):settings.intervals[k]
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
  period=settings.intervals.fast
  watchAccess()
  setInterval(tick,250)
  tick()
})

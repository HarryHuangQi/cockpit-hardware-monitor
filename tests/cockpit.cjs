// In-memory Cockpit contract simulation. No SSH or bridge privileges.
const {chromium}=require('playwright-core')
const fs=require('node:fs')
const assert=require('node:assert/strict')
const read=f=>fs.readFileSync(f,'utf8')
async function run(){
 const browser=await chromium.launch({channel:'chrome'})
 try{
  const page=await browser.newPage()
  const errors=[]
  page.setDefaultTimeout(6000)
  page.on('pageerror',e=>errors.push(e.message))
  const data=JSON.parse(read('local/demo.json'))
  data.hba={schema:1,group:'hba',boot:data.fast.boot,temperatures:{[data.inventory.hbas[0].pci]:58}}
  data.hba.controllers={'0000:05:00.0':{model:'Demo RAID',volumes:[{id:1,group:0,level:'RAID5',state:'Dgrd'}],
    disks:[{enclosure:'32',slot:0,id:7,state:'Onln',group:0},{enclosure:'32',slot:1,id:8,state:'GHS',group:null}]}}
  const disk=data.inventory.drives.find(d=>d.name==='sdc')
  data.smart.health.sdc={serial:disk.serial,sata:'6.0 Gb/s',status:'PASSED'}
  data.fast.gpu.push({...data.fast.gpu[0],uuid:'second',name:'<b>GPU 2</b>',fan:30})
  data.state.processes.push({uuid:'second',pid:42,name:'other-gpu-process',used:100})
  const api=`const api=window.cockpit=new EventTarget()
    const data=${JSON.stringify(data)}
    api.language='en'
    api.locale=po=>{api.language=po[''].language}
    api.file=()=>({read:async()=>location.search?null:JSON.stringify({columns:3,logging:{mount:'/mnt/demo'}}),close:()=>{}})
    api.user=async()=>({home:'/home/test'})
    api.auth=new EventTarget()
    Object.assign(api.auth,{valid:true,Current:'none',wait:f=>f()})
    api.dbus=()=>({proxy:()=>api.auth})
    api.calls=[];api.writes=[];api.closed=0
    api.spawn=(argv,options)=>{
      if(argv.at(-1).endsWith('/journal.py')){
        const out=Promise.resolve(JSON.stringify({files:1,size:800}))
        out.input=raw=>api.writes.push({options,record:JSON.parse(raw)})
        return out
      }
      api.calls.push({argv,options})
      const k=argv.at(-1)==='--native'?argv.at(-2):argv.at(-1)
      const d={...data[k],source:'system',sample_unix_ms:Date.now(),monotonic_ms:performance.now()}
      let fail
      const p=new Promise((resolve,reject)=>{
        fail=reject
        if(api.hang)return
        if(options.superuser==='require')return resolve(JSON.stringify({...d,privileged:true}))
        if(k==='ipmi')return resolve(JSON.stringify({...d,sensors:null,errors:[{component:'IPMI',message:'超时'}]}))
        if(api.fail&&k==='fast')return reject(Error('offline'))
        resolve(JSON.stringify(d))
      })
      p.close=()=>{api.closed++;fail(Error('cancelled'))}
      return p
    }`
  let chinese=true
  await page.route('**/*',route=>{
   const path=new URL(route.request().url()).pathname
   if(path==='/base1/cockpit.js')return route.fulfill({contentType:'text/javascript',body:api})
   const name=path.split('/').at(-1)
   if(path.endsWith('/po.js'))return route.fulfill({contentType:'text/javascript',body:chinese?read('dist/hardware-monitor/po.zh.js'):''})
   if(!['appearance.js','i18n.js','index.html','styles.css','app.js','icons.js','model.js'].includes(name))return route.abort()
   return route.fulfill({body:read('dist/hardware-monitor/'+name),contentType:name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html'})
  })
  await page.goto('http://localhost/hardware-monitor/index.html')
  await page.locator('.slot').first().waitFor()
  assert.ok((await page.locator('body').innerText()).includes('超时'))
  const writes=await page.evaluate(()=>cockpit.writes)
  assert.deepEqual(writes.map(w=>w.record.group).sort(),['fast','inventory','ipmi','smart','state'])
  assert.ok(writes.every(w=>w.options.superuser===false))
  assert.ok(writes.find(w=>w.record.group==='ipmi').record.error)
  const calls=await page.evaluate(()=>cockpit.calls)
  assert.equal(calls.length,5)
  for(const {argv,options} of calls){
   assert.deepEqual(argv.slice(0,-1),['/usr/bin/python3','-I','-B','/home/test/.local/share/cockpit/hardware-monitor/collector.py'])
   assert.equal(options.superuser,false)
   assert.equal(options.err,'message')
  }
  await page.evaluate(()=>{cockpit.auth.Current='sudo';cockpit.auth.dispatchEvent(new Event('changed'))})
  await page.waitForFunction(()=>cockpit.calls.length>=8)
  const elevated=await page.evaluate(()=>cockpit.calls.filter(c=>c.options.superuser))
  assert.equal(elevated.length,3)
  for(const {argv,options} of elevated){
    assert.equal(options.superuser,'require')
    assert.deepEqual(argv.slice(0,-1),['/usr/bin/python3','-I','-B','/usr/local/libexec/hardware-monitor/health.py'])
    assert.ok(['ipmi','smart','hba'].includes(argv.at(-1)))
  }
  await page.waitForFunction(()=>document.querySelector('main').innerText.includes('286'))
  await page.locator('nav button').nth(3).click()
  await page.locator('.slot').nth(5).click()
  assert.match(await page.locator('main').innerText(),/卡温\s*58 °C/)
  assert.match(await page.locator('main').innerText(),/6.0 Gb\/s/)
  assert.ok(await page.evaluate(()=>cockpit.writes.some(w=>w.record.group==='hba'&&!w.options.superuser)))
  await page.locator('nav button').nth(4).click()
  const virtual=page.locator('tr').filter({hasText:'RAID5'})
  assert.match(await virtual.innerText(),/Dgrd.*32:0/)
  assert.doesNotMatch(await virtual.innerText(),/32:1/)
  await page.getByText('GHS',{exact:true}).first().waitFor()
  await page.locator('nav button').nth(1).click()
  assert.equal(await page.locator('main section').count(),2)
  assert.ok((await page.locator('main section').nth(1).innerText()).includes('other-gpu-process'))
  assert.equal(await page.locator('main b').count(),0)
  await page.evaluate(()=>cockpit.fail=true)
  await page.getByText('刷新',{exact:true}).click()
  await page.locator('.banner').waitFor()
  assert.ok((await page.locator('.banner').innerText()).includes('保留'))
  assert.ok(!(await page.locator('body').innerText()).includes('模拟数据'))
  await page.evaluate(()=>{cockpit.hang=true})
  await page.getByText('刷新',{exact:true}).click()
  await page.waitForFunction(()=>cockpit.calls.length>=20)
  const n=await page.evaluate(()=>{
   cockpit.hidden=true
   cockpit.dispatchEvent(new Event('visibilitychange'))
   return cockpit.calls.length
  })
  await page.waitForTimeout(2600)
  assert.equal(await page.evaluate(()=>cockpit.calls.length),n)
  assert.equal(await page.evaluate(()=>cockpit.closed),6)
  await page.goto('http://localhost/hardware-monitor/index.html?defaults')
  await page.locator('.bays .slot').first().waitFor()
  assert.equal(await page.locator('.unknown').count(),0)
  assert.equal(await page.evaluate(()=>cockpit.writes.length),0)
  await page.locator('.source').click()
  await page.getByText('监控日志未启用').waitFor()
  await page.locator('#sources button').click()
  await page.getByText('设置',{exact:true}).click()
  await page.getByLabel('仅系统接口').check()
  await page.evaluate(()=>cockpit.calls=[])
  await page.getByText('应用',{exact:true}).click()
  await page.waitForFunction(()=>cockpit.calls.length>=3)
  assert.deepEqual(await page.evaluate(()=>cockpit.calls.map(c=>c.argv.slice(4).join(' ')).sort()),['fast --native','inventory','state --native'])
  const picker=page.locator('#language')
  assert.equal(await page.title(),'硬件监控')
  assert.equal(await picker.inputValue(),'auto')
  await picker.selectOption('en')
  assert.equal(await page.title(),'Hardware Monitor')
  await page.reload()
  await page.getByText('Drive bays',{exact:true}).waitFor()
  assert.equal(await picker.inputValue(),'en')
  await page.getByText(/IPMI unavailable/).first().waitFor()
  assert.match(await page.locator('main').innerText(),/Timeout/)
  await picker.selectOption('auto')
  assert.equal(await page.title(),'硬件监控')
  chinese=false
  await page.reload()
  await page.getByText('Drive bays',{exact:true}).waitFor()
  assert.equal(await picker.inputValue(),'auto')
  await picker.selectOption('zh')
  await page.reload()
  await page.getByText('硬盘位置',{exact:true}).waitFor()
  assert.equal(await picker.inputValue(),'zh')
  await picker.selectOption('auto')
  assert.equal(await page.title(),'Hardware Monitor')
  assert.deepEqual(errors,[])
  console.log('Cockpit mock: package paths, unprivileged spawn, 2 GPUs, escaping, stale data, visibility + cancel PASS')
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})

const {chromium}=require('playwright-core')
const {spawn}=require('node:child_process')
const assert=require('node:assert/strict')
const url='http://127.0.0.1:8787/'
async function run(){
  const server=spawn('python',['-B','tools/preview.py','--offline'],{stdio:['ignore','pipe','inherit']})
  let browser
  try{
    await new Promise((resolve,reject)=>{
      server.once('error',reject)
      server.once('exit',code=>reject(Error('Preview exited: '+code)))
      server.stdout.once('data',resolve)
    })
    browser=await chromium.launch({channel:'chrome'})
    for(const [width,height,scheme] of [[1440,1150,'light'],[820,1180,'dark'],[390,844,'light']]){
      const page=await browser.newPage({viewport:{width,height},colorScheme:scheme})
      const errors=[],requests=[]
      page.on('pageerror',e=>errors.push(e.message))
      page.on('request',r=>requests.push(r.url()))
      page.setDefaultTimeout(6000)
      await page.goto(url)
      await page.getByText('模拟数据',{exact:false}).first().waitFor()
      await page.getByText('52 °C',{exact:true}).first().waitFor()
      assert.equal(await page.locator('.front .slot').count(),12)
      assert.equal(await page.locator('.rearBay').count(),2)
      assert.equal(await page.locator('.slot .badge').count(),2)
      assert.equal(await page.locator('.front .slots').evaluate(x=>getComputedStyle(x).gridTemplateColumns.split(' ').length),4)
      assert.equal(await page.locator('.brand img').count(),0)
      await page.screenshot({path:'local/preview-'+width+'.png',fullPage:true})
      await page.locator('.source').click()
      await page.locator('#sources button').click()
      await page.locator('.member').filter({hasText:'sdd1'}).click()
      await page.getByText(/槽位 6 · sdd/).waitFor()
      for(let n=0;n<7;n++){
        await page.locator('nav button').nth(n).click()
        const main=await page.locator('main').innerText()
        assert.doesNotMatch(main,/undefined|NaN|Infinity|Cannot read/)
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+width+' '+n)
        if(n===1)assert.match(main,/render-worker/)
        if(n===2)assert.equal(await page.locator('.core').count(),32)
        if(n===3)assert.match(main,/卡温 · ROC\s*52 °C/)
        if(n===4){assert.match(main,/16 GT\/s PCIe ×4/);assert.match(main,/6.0 Gb\/s/)}
        if(n===5)assert.match(main,/eth0/)
        if(n===6)assert.match(main,/Total_Power/)
      }
      await page.getByRole('button',{name:'切换明暗主题'}).click()
      await page.getByText('暂停',{exact:true}).click()
      await page.getByText('继续',{exact:true}).click()
      assert.ok(requests.every(r=>r.startsWith(url)&&(!r.includes('/api/')||r.endsWith('/demo'))))
      assert.deepEqual(errors,[])
      await page.close()
      console.log(width+'px · all seven pages PASS')
    }
  }finally{
    server.kill()
    if(browser)await browser.close()
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})

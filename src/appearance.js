import {tr} from './i18n.js'
import {icon} from './icons.js'

const root=document.documentElement
const dark=matchMedia('(prefers-color-scheme: dark)')
const defaults={mode:'auto',color:'',avatar:'',photo:'',area:'header',position:50,strength:60}
const presets=['','#2464cf','#108775','#bd4278','#7854ca','#bb6015']
const hex=/^#[0-9a-f]{6}$/i
const raster=/^data:image\/(?:webp|jpeg|png);base64,[a-z0-9+/]+=*$/i
const modes=['auto','light','dark']
const areas=['header','page','both']
let options,saved,draft,dialog,brand,portrait,lastPhoto,brandSource

function readSettings(){
  const data={...defaults}
  try{
    const value=JSON.parse(localStorage.getItem(options.key))
    if(!value)return data
    for(const key of ['avatar','photo']){
      const image=value[key]
      if(typeof image==='string'&&image.length<=1600000&&raster.test(image))data[key]=image
    }
    if(modes.includes(value.mode))data.mode=value.mode
    if(areas.includes(value.area))data.area=value.area
    if(typeof value.color==='string'&&hex.test(value.color))data.color=value.color
    for(const key of ['strength','position'])
      if(Number.isInteger(value[key])&&value[key]>=0&&value[key]<=100)data[key]=value[key]
  }catch{ /* Continue with a session-only theme if storage is unavailable. */ }
  return data
}

function save(value){
  try{
    if(Object.keys(defaults).every(key=>value[key]===defaults[key]))localStorage.removeItem(options.key)
    else localStorage.setItem(options.key,JSON.stringify(value))
    return true
  }catch{return false}
}

// Only re-encoded local raster pixels enter storage. Never persist the source file,
// embedded metadata, its path or a remote URL.
async function readPicture(file,avatar){
  if(!file||!file.size||file.size>10*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error()
  const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer())
  const signature=String.fromCharCode(...bytes)
  if(!(signature.startsWith('\xff\xd8\xff')||signature.startsWith('\x89PNG\r\n\x1a\n')||
       signature.startsWith('RIFF')&&signature.slice(8)==='WEBP'))throw Error()
  const image=await createImageBitmap(file)
  try{
    if(!image.width||!image.height||image.width*image.height>40000000)throw Error()
    const canvas=document.createElement('canvas')
    const limit=avatar?512:2048
    let scale=Math.min(1,limit/Math.max(image.width,image.height))
    for(let i=0;i<5;i++){
      canvas.width=Math.max(1,Math.round(image.width*scale))
      canvas.height=Math.max(1,Math.round(image.height*scale))
      const ctx=canvas.getContext('2d')
      ctx.imageSmoothingQuality='high'
      ctx.drawImage(image,0,0,canvas.width,canvas.height)
      const result=canvas.toDataURL('image/webp',.88)
      if(result.length<=(avatar?360000:1600000)&&raster.test(result))return result
      scale*=.72
    }
    throw Error()
  }finally{image.close()}
}

function node(tag,cls,text){
  const el=document.createElement(tag)
  if(cls)el.className=cls
  if(text)el.textContent=text
  return el
}
function action(label,handler,cls){
  const b=node('button',cls,label)
  b.type='button'
  b.onclick=handler
  return b
}
function accessible(el,label){
  el.setAttribute('aria-label',label)
  el.title=label
}
function picture(value){
  if(!value){const symbol=icon('sas');symbol.classList.add('avatarSymbol');return symbol}
  const img=node('img','portrait')
  img.alt=''
  img.src=value
  return img
}

function accent(hexColor,isDark){
  const base=hexColor.slice(1).match(/../g).map(v=>parseInt(v,16))
  const luminance=rgb=>rgb.reduce((sum,c,i)=>{
    const v=c/255
    return sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
  },0)
  let rgb=base
  for(let step=1;step<=20;step++){
    const l=luminance(rgb)
    if(isDark?l>=.42:l<=.16)break
    rgb=base.map(c=>Math.round(c+((isDark?255:0)-c)*step/20))
  }
  return 'rgb('+rgb.join(',')+')'
}

function apply(data){
  const isDark=data.mode==='dark'||(data.mode==='auto'&&dark.matches)
  root.dataset.mode=data.mode
  root.toggleAttribute('data-night',isDark)
  root.toggleAttribute('data-tint',!!data.color)
  if(data.color){
    root.style.setProperty('--ink',accent(data.color,isDark))
    root.style.setProperty('--tint',data.color)
  }else{
    root.style.removeProperty('--ink')
    root.style.removeProperty('--tint')
  }
  const header=!!data.photo&&data.area!=='page'
  const page=!!data.photo&&data.area!=='header'
  root.toggleAttribute('data-banner',header)
  root.toggleAttribute('data-paper',page)
  if(lastPhoto!==data.photo){
    root.style.setProperty('--photo',data.photo?'url("'+data.photo+'")':'none')
    lastPhoto=data.photo
  }
  root.style.setProperty('--photo-y',data.position+'%')
  root.style.setProperty('--photo-alpha',data.strength/100)
  const src=data.avatar||options.avatar
  if(brand){
    if(brandSource!==src){
      brandSource=src
      brand.replaceChildren(picture(src))
      portrait.querySelector('img')?.remove()
    }
    brand.classList.toggle('hasAvatar',!!src)
    brand.classList.toggle('customAvatar',!!data.avatar)
    updateBrand()
  }
}

export function updateBrand(){
  const data=draft||saved
  const name=data.avatar?tr('我的头像'):tr(options.name)
  accessible(brand,data.avatar?tr('查看头像'):tr(options.action))
  const img=brand.querySelector('img')
  if(img)img.alt=name
  portrait.querySelector('strong').textContent=name
  portrait.querySelector('button').textContent=tr('关闭')
}

export function setupAppearance(config){
  options={avatar:'',name:'',action:'选择头像',...config}
  saved=readSettings()
  dialog=node('dialog','appearance')
  dialog.id='appearance'
  dialog.style.setProperty('--default-color',options.defaultColor)
  dialog.setAttribute('aria-labelledby','lookHeading')
  portrait=document.querySelector('#portrait')
  document.body.append(dialog)
  brand=action('',()=>{
    const image=brand.querySelector('img')
    if(!image)return openAppearance()
    portrait.querySelector('img')?.remove()
    portrait.prepend(image.cloneNode())
    portrait.showModal()
  },'brand')
  brand.append(icon('sas'))
  apply(saved)
  dark.addEventListener('change',()=>apply(draft||saved))
  return brand
}

export function cycleMode(){
  const mode=saved.mode==='dark'?'light':saved.mode==='light'?'auto':dark.matches?'light':'dark'
  saved={...saved,mode}
  save(saved)
  apply(saved)
}

export function openAppearance(){
  if(dialog.open)return
  draft={...saved}
  let pending=0
  const error=node('p','lookError')
  error.setAttribute('role','alert')
  const heading=node('h2','',tr('外观'))
  heading.id='lookHeading'
  const cancel=()=>dialog.close()
  const top=node('div','lookHead')
  const close=action('×',cancel,'lookClose')
  accessible(close,tr('关闭'))
  top.append(heading,close)

  const preview=node('div','lookPreview')
  const face=node('div','lookFace')
  let faceSource
  const caption=node('div','lookCaption')
  caption.append(node('strong','',tr('硬件监控中心')),node('span','',tr('实时预览')))
  preview.append(face,caption)
  function select(label,key,values,labels){
    const el=node('select')
    accessible(el,label)
    values.forEach((v,i)=>el.append(new Option(tr(labels[i]),v)))
    el.value=draft[key]
    el.onchange=()=>{draft[key]=el.value;refresh()}
    return el
  }
  const mode=select(tr('显示模式'),'mode',modes,['跟随系统','浅色','深色'])
  const palette=node('div','lookColors')
  const color=node('input','lookColor')
  color.type='color'
  accessible(color,tr('自定义颜色'))
  const code=node('input','lookHex')
  code.type='text'
  code.maxLength=7
  code.spellcheck=false
  accessible(code,tr('十六进制颜色'))
  const swatches=presets.map((value,i)=>{
    const title=tr(['默认配色','海蓝','松绿','玫红','紫罗兰','琥珀'][i])
    const b=action('',()=>{draft.color=value;refresh()},'swatch')
    accessible(b,title)
    if(value)b.style.setProperty('--swatch',value)
    else b.classList.add('original')
    return b
  })
  const custom=node('div','lookCustom')
  custom.append(color,code)
  palette.append(...swatches,custom)
  color.oninput=()=>{draft.color=color.value;refresh()}
  code.oninput=()=>{
    const valid=hex.test(code.value)
    code.setAttribute('aria-invalid',String(!valid))
    if(valid){draft.color=code.value;refresh()}
    else commit.disabled=true
  }
  const title=node('div','lookHead')
  title.append(node('strong','',tr('主题色')),mode)
  const images=node('div','lookImages')
  function upload(key,label){
    const input=node('input')
    input.type='file'
    input.accept='image/png,image/jpeg,image/webp'
    input.hidden=true
    input.setAttribute('aria-label',label)
    const pick=action(label,()=>input.click())
    const remove=action(tr('还原'),()=>{draft[key]='';refresh()},'lookLink')
    accessible(remove,tr('还原')+' · '+label)
    input.onchange=async()=>{
      const file=input.files[0]
      if(!file)return
      input.value=''
      error.textContent=''
      const working=draft
      pick.disabled=true
      pending++
      refresh()
      try{
        const result=await readPicture(file,key==='avatar')
        if(working===draft)draft[key]=result
      }catch{
        if(working===draft)error.textContent=tr('无法读取图片，请选择不超过 10 MB、4000 万像素的 PNG、JPEG 或 WebP。')
      }finally{
        pending--
        pick.disabled=false
        if(working===draft)refresh()
      }
    }
    const cell=node('div','lookUpload')
    cell.append(input,pick,remove)
    images.append(cell)
    return remove
  }
  const restoreFace=upload('avatar',tr('选择头像'))
  const restorePhoto=upload('photo',tr('选择背景图'))
  const photoOptions=node('div','lookOptions')
  const area=select(tr('背景位置'),'area',areas,['仅顶栏','仅页面','顶栏和页面'])
  function range(label,key){
    const row=node('label','lookRange',label)
    const el=node('input')
    el.type='range'
    el.min=0;el.max=100
    el.setAttribute('aria-label',label)
    const val=node('span')
    el.oninput=()=>{draft[key]=Number(el.value);refresh()}
    row.append(el,val)
    photoOptions.append(row)
    return ()=>{el.value=draft[key];val.textContent=draft[key]+'%'}
  }
  const sliders=[]
  photoOptions.append(area)
  for(const [label,key] of [['图片强度','strength'],['垂直位置','position']])
    sliders.push(range(tr(label),key))
  const foot=node('div','lookFoot')
  const reset=action(tr('恢复默认'),()=>{draft={...defaults};error.textContent='';refresh()},'lookLink')
  const commit=action(tr('保存外观'),()=>{
    if(!save(draft)){
      error.textContent=tr('浏览器无法保存外观，请检查站点存储空间或换用更小的图片。')
      return
    }
    saved=draft
    dialog.close()
  },'lookSave')
  foot.append(reset,action(tr('取消'),cancel),commit)
  function refresh(){
    apply(draft)
    mode.value=draft.mode
    area.value=draft.area
    const src=draft.avatar||options.avatar
    if(faceSource!==src){
      faceSource=src
      face.replaceChildren(picture(src))
    }
    swatches.forEach((button,i)=>button.setAttribute('aria-pressed',String(presets[i]===draft.color)))
    color.value=draft.color||options.defaultColor
    code.value=color.value
    custom.classList.toggle('picked',!presets.includes(draft.color))
    code.removeAttribute('aria-invalid')
    restoreFace.disabled=!draft.avatar||!!pending
    restorePhoto.disabled=!draft.photo||!!pending
    photoOptions.hidden=!draft.photo
    sliders.forEach(update=>update())
    reset.disabled=commit.disabled=!!pending
  }
  dialog.onclose=()=>{draft=null;apply(saved)}
  dialog.replaceChildren(top,preview,title,palette,images,photoOptions,
    node('p','note',tr('图片仅保存在此浏览器，不会上传。支持 PNG、JPEG 和 WebP，最大 10 MB。')),error,foot)
  refresh()
  dialog.showModal()
}

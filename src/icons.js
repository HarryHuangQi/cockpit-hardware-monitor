const paths={
 home:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 cpu:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3m-6 14v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
 gpu:'M2 5h20v13H2zM4 18v2m4-2v2m3-2v2m3-2v2M12 11.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM16 9h3m-3 3h3m-3 3h2',
 mem:'M2 5h20v12H2zM5 9v4m4-4v4m5-4v4m4-4v4M6 17v2m4-2v2m4-2v2m4-2v2',
 sas:'M3 3h18v7H3zM3 14h18v7H3zM6 6.5h1m3 0h1M6 17.5h1m3 0h1',
 disk:'M5 4h14l3 10v6H2v-6L5 4Zm-3 10h20M6 17h1m3 0h1',
 net:'M9 2h6v6H9zM2 16h6v6H2zM16 16h6v6h-6zM12 8v4m-7 4v-4h14v4',
 ipmi:'M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0Zm3-6v10m6-13h3m-3 4h2',
 power:'M14 2 4 14h7l-1 8 10-12h-7z',
 play:'M6 4v16l14-8z',pause:'M8 5v14M16 5v14',
 refresh:'M21 10a9 9 0 0 0-15-5L3 8m0-6v6h6m-6 6a9 9 0 0 0 15 5l3-3m0 6v-6h-6',
 chart:'M2 12h5l4-9 4 18 3-9h4',right:'m9 6 6 6-6 6',
 ok:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM8 12l3 3 5-6',
 info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5m0-9v.3',
 warning:'M12 3 1.5 21h21L12 3Zm0 6v5m0 3v.2',
 theme:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 3v18a9 9 0 0 0 0-18Z',
 air:'M2 8h10a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M3 16h10a3 3 0 1 1-3 3'
}
export function gauge(value){
  const graph=svg('svg',{viewBox:'0 0 84 72',class:'gauge','aria-hidden':'true'})
  const d='M15 62A34 34 0 1 1 69 62'
  graph.append(svg('path',{d,stroke:'currentColor',opacity:.13,'stroke-width':7}),
    svg('path',{d,stroke:'currentColor','stroke-width':7,pathLength:100,'stroke-dasharray':value+' 100'}))
  for(let i=0;i<=20;i++)graph.append(svg('path',{d:i%5?'M42 16v2':'M42 16v5',transform:'rotate('+(-142+i*14.2)+' 42 41)',opacity:.6,stroke:'currentColor'}))
  graph.append(svg('path',{d:'M42 41V25',transform:'rotate('+(-142+value*2.84)+' 42 41)',stroke:'currentColor','stroke-width':2.5}),
    svg('circle',{cx:42,cy:41,r:3.6,fill:'currentColor'}))
  return graph
}
export function svg(type,attrs={}) {
  const el=document.createElementNS('http://www.w3.org/2000/svg',type)
  for(const [k,v] of Object.entries(attrs)) el.setAttribute(k,v)
  return el
}
export function icon(key) {
  const el=svg('svg',{viewBox:'0 0 24 24',class:'icon','aria-hidden':'true'})
  el.append(svg('path',{d:paths[key],fill:'none','fill-rule':'evenodd'}))
  return el
}

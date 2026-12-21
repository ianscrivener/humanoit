import {Color} from 'three'
import {spectralGain} from './spectrum.js'

// Hand-picked endpoints in display RGB. Horizontal motion goes from rose
// to gold. Depth runs from light to dark, on the same base color used by the
// whole character. The optical profile and local edits remain independent.
const bands=[
  [[250,215,213],[253,228,189]],
  [[225,162,156],[233,185,125]],
  [[175,109,100],[187,132,72]],
  [[103,59,59],[121,77,38]],
  [[36,23,29],[48,31,17]]
]
const bound=x=>Math.min(1,Math.max(0,x))
const mix=(a,b,t)=>a+t*(b-a)
function row(depth){
  const offset=bound(depth)*(bands.length-1),i=Math.min(bands.length-2,Math.floor(offset))
  return bands[i].map((edge,k)=>edge.map((v,j)=>mix(v,bands[i+1][k][j],offset-i)))
}
const hex=rgb=>'#'+rgb.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('')
export function toneSwatch(warmth,depth){
  if(!Number.isFinite(warmth)||!Number.isFinite(depth))throw Error('Invalid tone coordinates')
  const [a,b]=row(depth)
  return hex(a.map((v,j)=>mix(v,b[j],bound(warmth))))
}
const rows=Array.from({length:513},(_,i)=>row(i/512))
// Project a custom swatch onto each horizontal segment. Half a depth step
// spans less than one display level. Out-of-gamut targets land on the edge.
export function estimateTone(target){
  if(typeof target!=='string'||!/^#[0-9a-f]{6}$/i.test(target))throw Error('Invalid target swatch')
  const [r,g,b]=target.slice(1).match(/../g).map(v=>parseInt(v,16))
  let depth,warmth,best=Infinity
  for(let i=0;i<rows.length;i++){
    const [a,z]=rows[i],dr=z[0]-a[0],dg=z[1]-a[1],db=z[2]-a[2]
    const t=bound(((r-a[0])*dr+(g-a[1])*dg+(b-a[2])*db)/(dr*dr+dg*dg+db*db))
    const error=(a[0]+t*dr-r)**2+(a[1]+t*dg-g)**2+(a[2]+t*db-b)**2
    if(error<best){depth=i/512;warmth=t;best=error}
  }
  return {warmth,depth,swatch:toneSwatch(warmth,depth),error:Math.sqrt(best)}
}

// Mirror the shader's broad absorption and saturation before lighting,
// anatomical masks and painted layers. This is an estimate of clean skin.
export function restSwatch(base,s){
  const rgb=new Color(base)
  const gain=spectralGain(s,rgb.r)
  const r=rgb.r*gain[0],g=rgb.g*gain[1],b=rgb.b*gain[2]
  const y=.2126*r+.7152*g+.0722*b,k=s.skinSaturation*.01
  rgb.setRGB(mix(y,r,k),mix(y,g,k),mix(y,b,k))
  return '#'+rgb.getHexString()
}
export function matchTone(target,s){
  const start=estimateTone(target),rgb=target.slice(1).match(/../g).map(v=>parseInt(v,16))
  let best
  function tryTone(x,y){
    const warmth=bound(x),depth=bound(y),base=toneSwatch(warmth,depth)
    const swatch=restSwatch(base,s)
    const error=Math.hypot(...swatch.slice(1).match(/../g).map((v,i)=>parseInt(v,16)-rgb[i]))
    if(!best||error<best.error)best={warmth,depth,base,swatch,error}
  }
  tryTone(start.warmth,start.depth)
  // Pigment absorption is nonlinear in the base red channel. Refine a
  // bounded grid only on explicit color matches, never on every slider tick.
  for(let y=0;y<=24;y++)for(let x=0;x<=8;x++)tryTone(x/8,y/24)
  for(let step=.5;step>.006;step*=.5){
    const {warmth,depth}=best
    for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++)tryTone(warmth+x*step/8,depth+y*step/24)
  }
  return best
}

export function tonePicker(edit){
  const root=document.createElement('div')
  root.className='sk-picker'
  root.innerHTML=`<div><span>Rose</span><span>Gold</span></div>
    <div class="sk-palette">
      <canvas width="320" height="112" tabindex="0" aria-label="Base tone. Use left and right for warmth, up and down for depth."></canvas>
      <i></i>
    </div>
    <div><span class="sk-position"></span></div>
    <div class="sk-tone sk-match" title="Estimate the closest base tone with the current pigment settings, before local edits and lighting.">
      <label>Match color <input type="color" aria-label="Target complexion"></label><output></output>
    </div>`
  const canvas=root.querySelector('canvas'),marker=root.querySelector('i')
  const label=root.querySelector('.sk-position'),match=root.querySelector('input'),output=root.querySelector('output')
  const {width,height}=canvas,g=canvas.getContext('2d'),chart=g.createImageData(width,height)
  for(let y=0,i=0;y<height;y++){
    const [a,b]=row(y/(height-1))
    for(let x=0;x<width;x++){
      for(let j=0;j<3;j++)chart.data[i++]=mix(a[j],b[j],x/(width-1))
      chart.data[i++]=255
    }
  }
  g.putImageData(chart,0,0)
  let target,point,pointer,settings
  function refresh(color,s){
    settings=s
    const tone=restSwatch(color,s)
    if(output.value!=='≈ '+tone.toUpperCase()){
      match.value=tone
      output.value='≈ '+tone.toUpperCase()
    }
    if(target===color)return
    target=color
    point=estimateTone(color)
    const {warmth,depth,swatch}=point
    marker.style.left=100*warmth+'%'
    marker.style.top=100*depth+'%'
    marker.style.background=swatch
    label.textContent='Warmth '+Math.round(warmth*100)+'% · Depth '+Math.round(depth*100)+'%'
    if(point.error>=1)label.textContent+=' · Nearest'
  }
  match.onchange=()=>{
    const requested=match.value
    const fitted=matchTone(requested,settings)
    edit(look=>look.skin=fitted.base)
    match.value=requested
  }
  function set(x,y,phase){
    const color=toneSwatch(x,y)
    edit(look=>look.skin=color,phase)
  }
  canvas.onpointermove=e=>{
    if(e.pointerId!==pointer)return
    const r=canvas.getBoundingClientRect()
    set((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,'drag')
  }
  canvas.onpointerdown=e=>{
    if(e.button!==0||pointer!==undefined)return
    pointer=e.pointerId
    canvas.setPointerCapture(pointer)
    canvas.onpointermove(e)
  }
  canvas.onlostpointercapture=e=>{
    if(e.pointerId!==pointer)return
    pointer=undefined
    const color=target
    edit(look=>look.skin=color,'end')
  }
  canvas.onkeydown=e=>{
    const step=e.shiftKey?.1:.025
    const d={ArrowUp:[0,-step],ArrowDown:[0,step],ArrowLeft:[-step,0],ArrowRight:[step,0]}[e.key]
    if(!d)return
    e.preventDefault()
    e.stopPropagation()
    set(point.warmth+d[0],point.depth+d[1],'commit')
  }
  return {root,refresh}
}

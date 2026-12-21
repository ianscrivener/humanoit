import {Color} from 'three'
import {random,smooth,TAU,sat} from './surface.js'

// The white of the eye picks up a small amount of the surrounding skin
// color. Keep this in linear light and independent of the stored override.
export function scleraTint(sclera,{skin,faceFidelity}){
  if(sclera.bUseCustomTint)return sclera.Tint.slice(0,3)
  if(faceFidelity!==true||!skin)return [1,1,1]
  const {r,g,b}=skin.isColor?skin:new Color(skin)
  const shade=.82+.12*Math.sqrt(sat(.21*r+.72*g+.07*b))
  return [r,g,b].map(v=>shade+.06*sat(v))
}

// One set of pigment and vascular layers covers the entire globe, including
// the corners sampled by the baker when an eye rolls. Units here are mm.
export const shellSize=1024
const mm=shellSize*.165/6.04

// Periodic value noise. All octaves share the tile boundary, including the
// finest ripples where a texture repeat is visible under a sharp light.
function noise(size,rand,grids){
  const out=new Float32Array(size*size),cell=new Uint16Array(size),weight=new Float64Array(size)
  for(const [n,gain] of grids){
    const lattice=new Float32Array(n*n)
    for(let k=0;k<n*n;k++)lattice[k]=(rand()-.5)*2*gain
    const row=new Float32Array(n+1)
    for(let i=0;i<size;i++){
      const t=i*n/size
      cell[i]=Math.floor(t)
      weight[i]=smooth(0,1,t-cell[i])
    }
    for(let y=0,k=0;y<size;y++){
      const b=cell[y],f=weight[y]
      for(let i=0;i<n;i++)row[i]=lattice[b*n+i]*(1-f)+lattice[(b+1)%n*n+i]*f
      row[n]=row[0]
      for(let x=0;x<size;x++,k++){
        const a=cell[x],t=weight[x]
        out[k]+=row[a]*(1-t)+row[a+1]*t
      }
    }
  }
  return out
}

// Tortuous vessels split as they approach the limbus. Their initial course
// follows the globe, with short, less radial offshoots further inside.
function tributaries(rand){
  const w=shellSize,field=new Float32Array(w*w)
  function grow(x,y,a,r,length,depth){
    let next=.32+rand()*.95,bearing=a,turn=0
    const phase=rand()*TAU
    for(let d=0;d<length;d+=.045){
      const d2=x*x+y*y
      if(d2<23||d2>18*18)break
      const taper=smooth(0,.55,1-d/length)
      const u=x*mm+w/2,v=y*mm+w/2
      const radius=1+mm*r*(.24+.58*taper)
      const gain=taper*Math.min(1,r*25)*(depth===2?smooth(0,2.5,d):1)
      const span=Math.ceil(radius*1.65)
      for(let j=Math.floor(v)-span;j<=v+span;j++)for(let i=Math.floor(u)-span;i<=u+span;i++){
        const k=i+j*w,q=((i-u)**2+(j-v)**2)/(radius*radius)
        field[k]=Math.max(field[k],gain/(1+q*(1+.6*q)))
      }
      turn=.72*turn+(rand()-.5)*.28
      bearing+=turn+.063*(a-bearing)+.048*Math.sin(9*d+phase)
      x+=.045*Math.cos(bearing);y+=.045*Math.sin(bearing)
      if(depth&&d>next&&length-d>1){
        grow(x,y,bearing+(rand()<.5?1:-1)*(.4+rand()*.9),r*.67,(length-d)*(.4+rand()*.55),depth-1)
        next=d+.46+rand()*1.45
      }
    }
  }
  const count=52
  for(let j=0;j<count;j++){
    const a=TAU*(j+rand())/count,d=10.1+4*rand()
    grow(d*Math.cos(a),d*Math.sin(a),a+Math.PI+(rand()-.5)*.75,.013+.042*rand(),5.4+4.5*rand(),2)
  }
  return field
}

// Split one-time setup into short tasks while the iris maps load.
const pause=()=>new Promise(resolve=>setTimeout(resolve,0))
export async function scleraMaps(){
  const w=shellSize,count=w*w,rand=random(627491)
  const veins=tributaries(rand)
  await pause()
  // Low-frequency pigment varies across the entire eye. Use a patch of
  // turbulent fine capillaries tiled at 1:1 over two slower fields.
  const tissue=noise(256,rand,[[12,.53],[25,.29],[61,.15],[133,.09]])
  const web=noise(256,rand,[[53,.56],[96,.32],[159,.22]])
  const fine=noise(256,rand,[[44,.26],[115,.19],[220,.12]])
  const base=new Uint8ClampedArray(count*3),vessels=new Uint8ClampedArray(count*3)
  const low=new Float32Array(257),middle=new Float32Array(257)
  for(let y=0,k=0;y<w;y++){
    if(y%256===0)await pause()
    const row=(y>>2)*256,next=(row+256)&65535,v=(y&3)*.25
    for(let x=0;x<256;x++){
      low[x]=tissue[row+x]*(1-v)+tissue[next+x]*v
      middle[x]=web[row+x]*(1-v)+web[next+x]*v
    }
    low[256]=low[0];middle[256]=middle[0]
    const granular=(y&255)<<8,dy=(y-w/2)**2
    for(let x=0;x<w;x++,k++){
      const i=k*3,a=x>>2,u=(x&3)*.25
      const shade=low[a]*(1-u)+low[a+1]*u
      const capillary=middle[a]*(1-u)+middle[a+1]*u+fine[granular+(x&255)]
      const radius=Math.sqrt((x-w/2)**2+dy)/mm
      // Leave clear tissue between branches. The broad pink band belongs
      // near the corners, beyond the inner ring of fine vessels.
      const d=radius+shade*1.25
      const depth=.36*smooth(5.7,13,d)+.64*smooth(10.4,14.7,d)
      const network=1-smooth(0,.32,Math.abs(capillary))
      const variation=shade*6+capillary*4
      // Vary visibility under the tissue instead of drawing solid lines.
      const vessel=smooth(4.8,7.2,radius)*veins[k]*Math.max(0,.88+.66*shade+.55*capillary)
      const blush=network*8+vessel*33+shade*12
      base[i]=190+variation+depth*6+vessel*2
      base[i+1]=190+variation-depth*45-blush
      base[i+2]=186+variation-depth*50-blush
      // The intensity control multiplies this second layer in linear RGB.
      // Keep most of it light, with contrast concentrated along branches.
      const congestion=network*20+vessel*42+shade*15
      vessels[i]=243+variation-depth*9-vessel*8
      vessels[i+1]=239-depth*14-congestion
      vessels[i+2]=238-depth*14-congestion
    }
  }
  return {base:new Uint8Array(base.buffer),veins:new Uint8Array(vessels.buffer)}
}

// Central differences on a continuous, repeating wet film. Keep the normal
// in tangent space so that the material strength and UV controls still apply.
export async function tearNormals(){
  const w=1024,rand=random(19849)
  await pause()
  const height=noise(w,rand,[[6,1],[11,.66],[26,.45],[52,.24]])
  await pause()
  const ripple=noise(256,rand,[[27,.075],[73,.016],[126,.005]])
  for(let y=0,k=0;y<w;y++)for(let x=0;x<w;x++,k++)height[k]+=ripple[(y%256)*256+x%256]
  const data=new Uint8Array(4*w*w)
  for(let j=0,k=0;j<w;j++){
    if(j%256===0)await pause()
    const up=(j+w-1)%w*w,down=(j+1)%w*w
    for(let i=0;i<w;i++,k+=4){
      const x=(height[j*w+(i+w-1)%w]-height[j*w+(i+1)%w])*5.4
      const y=(height[up+i]-height[down+i])*5.4
      const z=127.5/Math.sqrt(1+x*x+y*y)
      data[k]=Math.round(127.5+x*z)
      data[k+1]=Math.round(127.5+y*z)
      data[k+2]=Math.round(127.5+z)
      data[k+3]=255
    }
  }
  return {data,width:w,height:w}
}

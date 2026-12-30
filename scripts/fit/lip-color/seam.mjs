import {linearY} from '../render-lab/fit.mjs'
import {readHit} from '../skin-transfer/projection.mjs'

// Measure the seal in each image independently. Its colour is never a
// training sample, and this test cannot move a camera, landmark or pixel.
export function findSeal(px,width,height,x,lo,hi,pitch){
  const margin=Math.max(1,Math.round(1.5/pitch)),half=Math.max(1,Math.round(.5/pitch))
  if(x<half||x>=width-half||!(hi-lo>=margin*1.5)||lo<margin||hi>=height-margin)return null
  const sample=y=>{
    let v=0
    for(let a=x-half;a<=x+half;a++)v+=linearY(px,width*y+a)
    return v/(2*half+1)
  }
  let best=0,seal=null
  for(let y=lo;y<=hi;y++){
    const here=sample(y),up=sample(y-margin),down=sample(y+margin)
    const rise=Math.min(up,down)-here
    if(rise<.008||rise<.14*here)continue
    const score=rise/(.025+here)
    if(score>best){best=score;seal=y}
  }
  return seal
}

export function sealColumns(mesh,ray,view,render){
  const {width,height,camera,photo}=view
  const pitch=1000*(camera.top-camera.bottom)/height
  const low=new Int32Array(width).fill(height),high=new Int32Array(width).fill(-1)
  const hit={}
  for(let i=0;i<ray.triangle.length;i++){
    if(!readHit(mesh,ray,i,hit)||!hit.region||hit.rim<.3||hit.exterior<.62||Math.abs(hit.band)>.85)continue
    const x=i%width,y=Math.floor(i/width)
    low[x]=Math.min(low[x],y)
    high[x]=Math.max(high[x],y)
  }
  const gaps=[],columns=[]
  for(let x=0;x<width;x++){
    const lines=[photo,render].map(p=>findSeal(p,width,height,x,low[x],high[x],pitch))
    if(lines.includes(null))continue
    const [ref,fit]=lines,gap=(ref-fit)*pitch
    gaps.push(gap)
    if(Math.abs(gap)<=2)columns[x]={ref,fit}
  }
  gaps.sort((a,b)=>a-b)
  const offsets=gaps.map(Math.abs).sort((a,b)=>a-b)
  return {report:{measured:gaps.length,kept:columns.filter(Boolean).length,
    medianOffsetMm:gaps[Math.floor(gaps.length*.5)]??null,p90Mm:offsets[Math.floor(gaps.length*.9)]??null},
    accept(i,which){
      const entry=columns[i%width]
      if(!entry)return false
      const y=Math.floor(i/width)
      const space=which===0?Math.min(entry.ref,entry.fit)-y:y-Math.max(entry.ref,entry.fit)
      return space*pitch>=1.15
    }}
}

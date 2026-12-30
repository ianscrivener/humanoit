import {Vector3} from 'three'
import {comparisonSheet} from '../../../src/wizard/comparison.js'
import {luminance,quantile} from './alignment.mjs'

export function sideLights(settings){
  // The daylight rig starts about 37 degrees to the left of the camera.
  // Opposing shallow keys expose narrow folds hidden by a front fill.
  const {views,...shared}=settings
  return [-30,104].map(lightAngle=>({...shared,lightAngle,keyElevation:22,keyPower:105,
    fillPower:54,edgePower:42,ambientPower:72,keyShadow:85}))
}

// A local ridge must persist above both flanks for several millimetres.
// Follow the same sensor location under every light, on the outside of
// each mouth corner. This is contrast evidence, never a geometry verdict.
export function cornerContrast(images,{width:w,height:h},x,y,side,spanMm=380){
  const px=h/spanMm
  function sample(image,across,up){
    const u=Math.round(x+side*px*across),v=Math.round(y-px*up)
    const r=Math.max(1,Math.round(px*.45))
    if(u<r||u+r>=w||v<r||v+r>=h)return null
    const values=[]
    for(let j=v-r;j<=v+r;j++)for(let i=u-r;i<=u+r;i++){
      const p=j*w+i
      if(image[p*4+3]<250)return null
      values.push(luminance(image,p))
    }
    return quantile(values)
  }
  const rows=[]
  for(let up=-8;up<=14;up+=1){
    const values={}
    for(const [key,image] of Object.entries(images)){
      const row=[]
      for(let across=1;across<=15;across+=.5)row.push(sample(image,across,up))
      values[key]=row
    }
    rows.push(values)
  }
  const stats={ridge:null,trough:null,change:null}
  function keep(key,score,sample){
    if(score>0&&(!stats[key]||score>stats[key].score))stats[key]={score,...sample}
  }
  for(let j=2;j<rows.length-2;j++)for(let i=5;i<=23;i++){
    const samples={}
    for(const key of Object.keys(images)){
      const values=[]
      for(let k=j-2;k<=j+2;k++){
        const row=rows[k][key]
        if([row[i],row[i-5],row[i+5]].includes(null))continue
        const a=row[i]-row[i-5],b=row[i]-row[i+5]
        values.push(a*b>0?Math.sign(a)*Math.min(Math.abs(a),Math.abs(b)):0)
      }
      if(values.length===5)samples[key]=quantile(values)
    }
    const {leftKey,rightKey}=samples
    if(leftKey===undefined||rightKey===undefined)continue
    const sample={outwardMm:1+i*.5,upMm:j-8,contrast:samples}
    keep('ridge',Math.max(leftKey,rightKey),sample)
    keep('trough',-Math.min(leftKey,rightKey),sample)
    keep('change',Math.abs(leftKey-rightKey),sample)
  }
  return stats
}

export function mouthCorners(images,size,mesh,camera){
  return [12074,6135].map((vertex,i)=>{
    const p=new Vector3().fromArray(mesh.positions,3*vertex).project(camera)
    const x=(1+p.x)*size.width/2-.5,y=(1-p.y)*size.height/2-.5
    return {vertex,x,y,side:i?'screen right':'screen left',
      ...cornerContrast(images,size,x,y,i?1:-1,1000*(camera.top-camera.bottom))}
  })
}

function png(pixels,{width,height}){
  const canvas=new OffscreenCanvas(width,height)
  canvas.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0)
  return canvas.convertToBlob()
}

// These are private light studies. They use the actual wizard compositor
// and the same measured framing on every view, without any wizard event.
export async function lightSheets({reference,control,calibrated,leftKey,rightKey,profileTop,size,alignment,signal}){
  const headFrame={front:alignment[0].marks,side:alignment[1].marks},files={}
  const frames={daylight:control,calibrated,'key-left':leftKey,'key-right':rightKey,'profile-top':profileTop}
  for(const [name,images] of Object.entries(frames)){
    if(!images)continue
    const result=images===control&&!Array.isArray(images)?control:{front:await png(images[0],size),side:await png(images[1],size)}
    const sheet=await comparisonSheet({nodeId:'head',reference,result,headFrame,signal,draft:true})
    files['study-'+name+(sheet.type==='image/jpeg'?'.jpg':'.png')]=sheet
  }
  return files
}

// In the native left camera, positive screen X goes behind the face and
// positive screen Y goes down. Compare an identical 12 mm section of the
// *displayed* surface under all lights. Its depth is view-axis distance,
// distinct from a registration-space verification on the neutral head.
export function profileSection(images,ray,mesh,camera,coverage={}){
  const {width:w,height:h}=ray
  const vertex=6135,p=new Vector3().fromArray(mesh.positions,3*vertex).project(camera)
  const px=h/(1000*(camera.top-camera.bottom))
  const x=(p.x+1)*w/2-.5+4*px,y=(1-p.y)*h/2-.5+8.6*px
  const offsetsMm=Array.from({length:13},(_,i)=>i-6)
  const depth=offsetsMm.map(d=>{
    const u=Math.floor(x),v=Math.floor(y+d*px),a=x-u,b=y+d*px-v
    if(u<0||u>=w-1||v<0||v>=h-1)return null
    const j=v*w+u
    const z=(1-b)*((1-a)*ray.depth[j]+a*ray.depth[j+1])+b*((1-a)*ray.depth[j+w]+a*ray.depth[j+w+1])
    return Number.isFinite(z)?z:null
  })
  const reliefMm=depth.some(v=>v===null)?null:(depth[0]+depth[12])/2-depth[6]
  const profiles={}
  for(const [name,image] of Object.entries(images)){
    const samples=offsetsMm.map(d=>{
      const u=Math.round(x),v=Math.round(y+d*px),values=[]
      const rx=Math.max(1,Math.round(px*.8)),ry=Math.max(1,Math.round(px*.4))
      if(u<rx||u>=w-rx||v<ry||v>=h-ry)return null
      for(let j=v-ry;j<=v+ry;j++)for(let i=u-rx;i<=u+rx;i++){
        const at=j*w+i
        if(image[4*at+3]>=250)values.push(luminance(image,at))
      }
      return quantile(values)
    })
    if(samples.some(v=>v===null)){profiles[name]=null;continue}
    const top=quantile(samples.slice(0,3)),middle=quantile(samples.slice(5,8)),bottom=quantile(samples.slice(10))
    profiles[name]={samples,midpoint:middle-(top+bottom)/2,
      drop:middle-bottom,range:Math.max(...samples)-Math.min(...samples)}
  }
  // A second fold below the first one can lie outside the geometry
  // section. Keep those samples separate, including rejected rays.
  const strip=profileStrip(images,{width:w,height:h,x,y,px,depth:ray.depth,...coverage})
  return {vertex,x,y,behindMm:4,belowMm:8.6,offsetsMm,depth,reliefMm,profiles,strip}
}

export function profileStrip(images,{width:w,height:h,x,y,px,depth,exclude,confidence}){
  const belowMm=Array.from({length:31},(_,i)=>i)
  const columns=[0,2,4,6,8,10].map(behindMm=>{
    const samples=belowMm.map(d=>{
      const u=Math.round(x+(behindMm-4)*px),v=Math.round(y+(d-8.6)*px)
      const rx=Math.max(1,Math.round(px*.8)),ry=Math.max(1,Math.round(px*.4))
      const ids=[]
      if(u>=rx&&u<w-rx&&v>=ry&&v<h-ry)
        for(let j=v-ry;j<=v+ry;j++)for(let i=u-rx;i<=u+rx;i++)ids.push(j*w+i)
      return {ids,centre:v*w+u}
    })
    const column={behindMm}
    for(const [key,image] of Object.entries(images))column[key]=samples.map(({ids})=>{
      const value=quantile(ids.filter(i=>image[4*i+3]>=250).map(i=>luminance(image,i)))
      return value===null?null:Math.round(value)
    })
    if(depth)column.depthMm=samples.map(({ids,centre})=>ids.length&&Number.isFinite(depth[centre])?Math.round(depth[centre]*100)/100:null)
    if(exclude)column.exclude=samples.map(({ids,centre})=>ids.length?exclude[centre]:64)
    if(confidence)column.confidence=samples.map(({ids,centre})=>ids.length?confidence[centre]:0)
    return column
  })
  return {belowMm,columns}
}

import {confidence} from '../../../src/app/appearance/transfer.js'
import {Vector3} from 'three'
import {atlasDepth,rasterize,readHit,splat} from './projection.mjs'
import {evidence,fuse,proposedSkin,ramp} from './pigment.mjs'

const kinds=['protected','skin','upper lip','lower lip','brow','beard','mustache']
const reasons=['measured','outside','protected','silhouette','grazing','mask','clip','groom','light','crease','low support','outside chart',
  'uncertain','unlit','shadow','specular','sss','geometry','hair','unknown']
const neutral=[160,130,110]
const linearLog=Float64Array.from({length:256},(_,i)=>{
  const v=i/255
  return Math.log(Math.max(.0003,v<.04045?v/12.92:((v+.055)/1.055)**2.4))
})
const light=(rgb,j)=>.2126*linearLog[rgb[j]]+.7152*linearLog[rgb[j+1]]+.0722*linearLog[rgb[j+2]]
export function logDelta(a,b,j){
  const g=linearLog[a[j+1]]-linearLog[b[j+1]]
  return [light(a,j)-light(b,j),linearLog[a[j]]-linearLog[b[j]]-g,linearLog[a[j+2]]-linearLog[b[j+2]]-g]
}
const rounded=v=>Math.round(v*1000)/1000
const difference=(a,b)=>a.map((x,i)=>rounded(x-b[i]))

export function kind({x,y,z,region,rim,band,exterior}){
  if(!region||/^(Neck|Throat|Crown|Back|Under chin|Eyes|Nose base|.*ear)$/.test(region))return 0
  const d=Math.abs(x)
  if(rim>1.2&&Math.abs(band)>.22&&Math.abs(band)<.82&&exterior>.75&&d<21)
    return band>0?2:3
  if(region==='Lip seam'||region==='Lips'||rim> -2)return 0
  if(region==='Brows'||(y>15&&y<35&&d>10&&d<59))return 4
  if(y< -39&&y> -60&&d<27)return 6
  if(region==='Jaw'||region==='Chin'||y< -30&&d<70)return 5
  if(z<55||d>65||y>62||d<22&&y< -26||Math.hypot((d-32)/24,(y-9)/13)<1)return 0
  return 1
}

// Running sums over valid skin only. Blurring the denominator separately
// stops a lash, a lip, an excluded patch or the background tinting skin.
function box(values,w,h,r){
  const tmp=new Float32Array(w*h),out=new Float32Array(w*h)
  for(let y=0;y<h;y++){
    let s=0
    for(let x=-r;x<w;x++){
      if(x+r<w)s+=values[y*w+x+r]
      if(x>r)s-=values[y*w+x-r-1]
      if(x>=0)tmp[y*w+x]=s
    }
  }
  for(let x=0;x<w;x++){
    let s=0
    for(let y=-r;y<h;y++){
      if(y+r<h)s+=tmp[(y+r)*w+x]
      if(y>r)s-=tmp[(y-r-1)*w+x]
      if(y>=0)out[y*w+x]=s
    }
  }
  return out
}

function appearance(){
  const hist=()=>Array.from({length:3},()=>new Uint32Array(256))
  return {n:0,hairOnly:0,ref:hist(),now:hist(),refLines:0,nowLines:0,refRidges:0,nowRidges:0,detail:0}
}
function median(hist,n){
  return hist.map(row=>{
    let s=0
    for(let i=0;i<256;i++)if((s+=row[i])>=n/2)return i
  })
}
function summarize(regions){
  const result={}
  for(const [key,a] of Object.entries(regions)){
    if(a.n<12&&a.detail<12)continue
    const reference=a.n>=12?median(a.ref,a.n):null,render=a.n>=12?median(a.now,a.n):null
    const lines=a.detail>=12?{
      reference:rounded(a.refLines/a.detail),render:rounded(a.nowLines/a.detail),
      delta:rounded((a.refLines-a.nowLines)/a.detail)
    }:null
    const ridges=a.detail>=12?{
      reference:rounded(a.refRidges/a.detail),render:rounded(a.nowRidges/a.detail),
      delta:rounded((a.refRidges-a.nowRidges)/a.detail)
    }:null
    result[key]={pixels:a.n,hairDetailOnly:a.hairOnly,reference,render,
      delta:reference?difference(reference,render):null,darkDetail:lines,continuousLines:ridges}
  }
  const cheek=result.cheeks?.delta
  if(cheek)for(const key of ['upper lip','lower lip'])if(result[key]?.delta){
    const relative=result[key].cheekRelative=difference(result[key].delta,cheek)
    result[key].relativeRedMinusGreen=relative[0]-relative[1]
    result[key].relativeLuma=rounded(.2126*relative[0]+.7152*relative[1]+.0722*relative[2])
  }
  return result
}

// A trough needs brighter neighbours on both sides. A uniformly dark
// patch or a single step in illumination is not a hair or a wrinkle.
function trough(field,i,r,w){
  let strength=0
  for(const stride of [r,r*w,r*(w+1),r*(w-1)])
    strength=Math.max(strength,Math.min(field[i-stride],field[i+stride])-field[i])
  return strength
}

// Require continuity along the tangent before treating a coloured trough
// as a possible crease. An isolated small spot can still be pigmentation.
function line(field,i,r,w,valid,type){
  if(i%w<3*r||i%w>=w-3*r)return false
  for(const [normal,tangent] of [[r,r*w],[r*w,r],[r*(w+1),r*(w-1)],[r*(w-1),r*(w+1)]]){
    let found=true
    for(const offset of [0,-2,2]){
      const p=i+offset*tangent
      if(!valid[p]||!valid[p+normal]||!valid[p-normal]||type[p]!==type[i]||
        Math.min(field[p-normal],field[p+normal])-field[p]<.06){found=false;break}
    }
    if(found)return true
  }
  return false
}

function cellName(k,{x,y}){
  // Keep the halves independent. Check measured contrast against the
  // beard and brow fitting tools before inferring follicle density.
  if(k===4)return 'brow/'+Math.floor(x/5)
  if(k===5||k===6)return kinds[k]+'/'+Math.floor(x/5)+'/'+Math.floor(y/5)
  if(k===1&&y>31)return 'forehead/'+Math.floor(x/10)+'/'+Math.floor(y/5)
}

function analyzeView(mesh,chart,view){
  const {width:w,height:h,camera,photo,render,bare,mask,exclude,confidence:quality}=view,n=w*h
  if(![w,h].every(d=>Number.isInteger(d)&&d>=32&&d<=4096)||n>4e6)throw Error('Invalid view size.')
  for(const input of [photo,render,...(bare?[bare]:[])])if(input?.length!==4*n)throw Error('Supply matching RGBA images.')
  if(mask&&mask.length!==n)throw Error('Mask must contain one byte per view pixel.')
  const ray=rasterize(mesh,camera,w,h)
  const valid=new Uint8Array(n),reason=new Uint8Array(n).fill(1),type=new Uint8Array(n)
  const field=()=>new Float32Array(n)
  const support=field(),L=field(),R=field(),B=field()
  const refLight=field(),nowLight=field(),edge=new Uint8Array(n)
  const hit={},regions={},cells={}
  const density=view.pixelsPerMm??(camera.isOrthographicCamera?h/(1000*(camera.top-camera.bottom)):h/380)
  if(!(density>0&&density<=32))throw Error('Check the calibrated pixel scale.')
  const r=Math.max(1,Math.round(density))
  for(let i=0;i<n;i++){
    const j=4*i
    if(!readHit(mesh,ray,i,hit))continue
    const k=type[i]=kind(hit)
    const hairOnly=exclude[i]===32&&k>=4
    if(exclude[i]&&!hairOnly){
      reason[i]=13+Math.min(6,31-Math.clz32(exclude[i]&-exclude[i]))
      continue
    }
    if(quality[i]<128){reason[i]=12;continue}
    if(k===0){reason[i]=2;continue}
    if(hit.facing<.23){reason[i]=4;continue}
    if(i<w*r||i>=n-w*r||i%w<r||i%w>=w-r||
      [i-1,i+1,i-w,i+w].some(a=>Math.abs(ray.depth[a]-ray.depth[i])>3)){
      reason[i]=3;continue
    }
    if(photo[j+3]<245||render[j+3]<245||mask&&mask[i]===0){reason[i]=5;continue}
    if(Math.max(photo[j],photo[j+1],photo[j+2],render[j],render[j+1],render[j+2])>=249||
      Math.min(photo[j+1],render[j+1])<12){reason[i]=6;continue}
    refLight[i]=light(photo,j)
    nowLight[i]=light(render,j)
    // A lone fiber flag permits strand contrast in groom regions only.
    // No hue measurement, skin solve or atlas contribution is permitted.
    if(hairOnly){valid[i]=2;reason[i]=18;continue}
    if(k!==1){valid[i]=1;reason[i]=2;continue}
    if(bare&&Math.max(...[0,1,2].map(c=>Math.abs(render[j+c]-bare[j+c])))>4){
      reason[i]=7;continue
    }
    valid[i]=1
    const x=hit.x,y=hit.y
    const anatomy=y<32?confidence(x,y,neutral,neutral):
      ramp(62,44,y)*ramp(58,48,Math.abs(x))
    const q=anatomy*ramp(.23,.68,hit.facing)*ramp(54,90,hit.z)*(mask?mask[i]/255:1)*quality[i]/255
    if(q<.025){reason[i]=2;continue}
    const [l,red,blue]=logDelta(photo,render,j)
    if(Math.abs(l)>1.05||Math.abs(red)>.48||Math.abs(blue)>.52){
      valid[i]=0;reason[i]=8;continue
    }
    support[i]=q;L[i]=q*l;R[i]=q*red;B[i]=q*blue
    reason[i]=0
  }
  const radius=Math.max(4,Math.round(6*density)),wide=a=>box(a,w,h,radius)
  const mass=wide(support),ambient=wide(L),tint=wide(R),cast=wide(B)
  const e=evidence(),diagnostic=new Uint8ClampedArray(4*n)
  const take=(a,j)=>{
    a.n++
    for(let c=0;c<3;c++){a.ref[c][photo[j+c]]++;a.now[c][render[j+c]]++}
  }
  for(let i=0;i<n;i++){
    if(!valid[i])continue
    readHit(mesh,ray,i,hit)
    const j=4*i,k=type[i]
    const name=k===1?hit.region==='Cheeks'?'cheeks':hit.region:kinds[k]
    const bin=cellName(k,hit),rows=[regions[name]??=appearance()]
    if(bin)rows.push(cells[bin]??=appearance())
    for(const a of rows)if(valid[i]===2)a.hairOnly++;else take(a,j)
    const neighborhood=[i-r,i+r,i-r*w,i+r*w,i-r*(w-1),i+r*(w-1),i-r*(w+1),i+r*(w+1)]
    let ridge=false
    if(neighborhood.every(p=>valid[p]&&type[p]===k&&Math.abs(ray.depth[p]-ray.depth[i])<5)){
      const threshold=k===1?.085:.14
      const ref=trough(refLight,i,r,w)>threshold,now=trough(nowLight,i,r,w)>threshold
      const refLine=ref&&line(refLight,i,r,w,valid,type),nowLine=now&&line(nowLight,i,r,w,valid,type)
      ridge=refLine||nowLine
      for(const a of rows){
        a.detail++;a.refLines+=ref;a.nowLines+=now
        a.refRidges+=refLine;a.nowRidges+=nowLine
      }
      edge[i]=ref+2*now
    }
    // Red = dark detail only in the reference. Blue = only in the
    // render. Ochre marks protected lip and groom evidence.
    const color=edge[i]===1?[237,72,65]:edge[i]===2?[80,139,255]:k!==1?[170,117,41]:[58,58,58]
    diagnostic.set([...color,255],j)
    if(!support[i])continue
    const fraction=mass[i]/(2*radius+1)**2
    if(fraction<.13){reason[i]=10;continue}
    const l=L[i]/support[i]-ambient[i]/mass[i]
    const red=R[i]/support[i]-tint[i]/mass[i],blue=B[i]/support[i]-cast[i]/mass[i]
    if(Math.abs(l)>.38||Math.abs(red)>.24||Math.abs(blue)>.24){reason[i]=8;continue}
    if(ridge||edge[i]&&Math.abs(red)<.04){reason[i]=9;continue}
    const q=support[i]*ramp(.13,.63,fraction)
    L[i]=l;R[i]=red;B[i]=blue
    reason[i]=11
    splat(hit,chart,(p,weight)=>{
      reason[i]=0
      const v=q*weight
      e.coverage[p]+=weight;e.weight[p]+=v
      e.light[p]+=v*l;e.red[p]+=v*red;e.blue[p]+=v*blue
    })
    if(!reason[i]&&!edge[i])diagnostic.set([55,74+150*q,86,255],j)
  }
  const counts=Object.fromEntries(reasons.map(label=>[label,0]))
  const supportByRegion={}
  for(let i=0;i<n;i++){
    const code=reason[i]
    counts[reasons[code]]++
    if(!type[i])continue
    const row=supportByRegion[kinds[type[i]]]??={projected:0,accepted:0,detailOnly:0,rejected:{}}
    row.projected++
    if(valid[i]===1)row.accepted++
    else if(valid[i]===2)row.detailOnly++
    else row.rejected[reasons[code]]=(row.rejected[reasons[code]]??0)+1
  }
  const report={counts,supportByRegion,regions:summarize(regions),cells:summarize(cells)}
  function inspect(x,y){
    if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||x>=w||y<0||y>=h)throw Error('Choose a pixel in the result.')
    const i=y*w+x,t=ray.triangle[i]
    const sample={x,y,reason:reasons[reason[i]],type:kinds[type[i]],confidence:quality[i],excluded:exclude[i]}
    if(valid[i]===1)Object.assign(sample,{reference:[...photo.slice(4*i,4*i+3)],render:[...render.slice(4*i,4*i+3)]})
    if(t<0)return sample
    return {...sample,triangle:t,ids:[...mesh.index.slice(3*t,3*t+3)],
      barycentric:[1-ray.u[i]-ray.v[i],ray.u[i],ray.v[i]],templateMm:readHit(mesh,ray,i)}
  }
  // Keep validation support fixed at the original permitted samples.
  // Reclassifying after a change could make a failed patch disappear.
  function reviewSamples(map,visit){
    for(let i=0;i<n;i++){
      if(reason[i]!==0)continue
      let weight=0
      splat(readHit(mesh,ray,i,hit),chart,(p,v)=>weight+=v*map.confidence[p])
      if(weight>.04)visit(4*i,weight*support[i],L[i],R[i],B[i])
    }
  }
  return {report,evidence:e,diagnostic,inspect,reviewSamples}
}

export function checkCalibration(views,expectedHashes){
  const {report}=views??{}
  const checks=['geometry','alignment','lighting','shadow','shader','sss','materials']
  const missing=checks.filter(k=>report?.gates?.[k]!==true)
  if(report?.ready!==true||missing.length)throw Error('Calibrate the render lab first. Unresolved: '+(missing.join(', ')||'review'))
  checkEvidence(views,expectedHashes)
}

// A read-only measurement still needs the exact inputs and calibrated
// cameras. This checks no authorization to fit, propose or write a skin.
export function checkEvidence(views,expectedHashes){
  const {report}=views??{}
  for(const key of ['geometry','look','front','left']){
    const hash=expectedHashes?.[key]
    if(!/^[\da-f]{64}$/i.test(hash)||hash!==report.hashes?.[key])
      throw Error('Stale calibration: '+key+'. Rebuild the lab packet.')
  }
  const directions=[]
  for(const angle of ['front','left']){
    const v=views[angle]
    if(!v?.camera?.isCamera)throw Error('Missing calibrated '+angle+' camera.')
    for(const key of ['exclude','confidence']){
      const buffer=v[key]
      if(!(buffer instanceof Uint8Array||buffer instanceof Uint8ClampedArray)||buffer.length!==v.width*v.height)
        throw Error('Missing calibrated '+angle+' '+key+' mask.')
    }
    directions.push(v.camera.getWorldDirection(new Vector3()))
  }
  if(Math.abs(directions[0].dot(directions[1]))>.75||directions[0].z>-.7||directions[1].x>-.7)
    throw Error('Use independent front and left calibrated cameras.')
}

export function analyzePair(mesh,views,look,expectedHashes){
  checkCalibration(views,expectedHashes)
  const chart=atlasDepth(mesh)
  const front=analyzeView(mesh,chart,views.front),left=analyzeView(mesh,chart,views.left)
  const fused=fuse(front.evidence,left.evidence,(look.skinMapWarm??50)/100)
  return {front,left,fused,report:{front:front.report,left:left.report,atlas:fused.counts},
    propose(strength){
      checkCalibration(views,expectedHashes)
      return proposedSkin(look,fused,strength)
    }}
}

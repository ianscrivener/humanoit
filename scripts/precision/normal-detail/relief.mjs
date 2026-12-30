// Independent geometry check in registered millimetres. The optional
// baseline fixes skin eligibility and screen locations before comparison.
import {DoubleSide,Ray,Vector3} from 'three'
import {readFileSync,realpathSync,statSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {camera,render} from '../../../src/precision/solve/head-orbit.js'
import {headParts,meshOf} from '../../../src/precision/solve/head-parts.js'
import {classifyScan,grid} from '../../../src/precision/solve/wrap-target.js'

const views=[[0,0],[42,0],[-42,0],[85,0],[-85,0],[0,-55],[0,35]]
const size=512,mm=.5,radius=3,spacing=3.6
const thresholds={reversedBelow:-.02,lostBelow:.25,overshotAbove:1.25}
const axes=Array.from({length:8},(_,i)=>[Math.cos(i*Math.PI/8),Math.sin(i*Math.PI/8)])
const round=x=>Number.isFinite(x)?Math.round(x*1e5)/1e5:null
const clamp=x=>Math.max(0,Math.min(1,x))

// Bilinear depth requires a continuous surface on all four rays.
function depth(A,x,y){
  const u=Math.floor(x),v=Math.floor(y),i=v*size+u
  const a=A[i],b=A[i+1],c=A[i+size],d=A[i+size+1]
  if(!(Math.max(a,b,c,d)-Math.min(a,b,c,d)<1.7))return NaN
  return (a+(b-a)*(x-u))*(1-y+v)+(c+(d-c)*(x-u))*(y-v)
}
function normal(A,i){
  return new Vector3(A[i-1]-A[i+1],A[i-size]-A[i+size],2*mm).normalize()
}

// Remove the endpoint slope of each chord. Three neighbouring chords
// must agree before promoting a scan extremum to a reference feature.
// Positive depth below the chord means a hollow, negative means a ridge.
function profile(A,x,y,[u,v],reference=false){
  const shape=new Float64Array(7)
  let center
  for(const shift of [0,-.7,.7]){
    const line=[]
    for(let t=-3;t<=3;t++){
      const z=depth(A,x+(u*t-v*shift)/mm,y+(v*t+u*shift)/mm)
      if(!Number.isFinite(z)||line.length&&Math.abs(z-line.at(-1))>2.1)return
      line.push(z)
    }
    const relief=.5*(line[0]+line[6])-line[3]
    if(!shift)center=relief
    if(reference&&(Math.abs(center)<.22||relief/center<.5||relief/center>1.6))return
    for(let j=1;j<6;j++)shape[j]+=(line[0]+(line[6]-line[0])*j/6-line[j])*(shift ? .25 : .5)
  }
  const h=shape[3]
  if(reference&&(Math.abs(h)<.22||.5*(shape[1]+shape[5])/h>.84||
    Math.max(shape[2]/h,shape[4]/h)>1.4))return
  return {h,shape}
}

function compare(row,side){
  const {expected,axis,depthMm}=row,sample=row[side]
  if(!sample)return {kind:'missing',error:Math.abs(expected.h),kept:0}
  const ratio=sample.h/expected.h
  const kind=ratio<thresholds.reversedBelow?'reversed':ratio<thresholds.lostBelow?'lost':
    ratio>thresholds.overshotAbove?'overshot':'matched'
  let loss=0
  for(let j=1;j<6;j++)loss+=(expected.shape[j]-sample.shape[j])**2
  return {kind,error:Math.abs(sample.h-expected.h),kept:clamp(ratio)*Math.abs(expected.h),
    rms:Math.sqrt(loss/5),depth:Math.abs(depthMm-sample.depth),angle:axis.angleTo(sample.axis)*180/Math.PI}
}
function stats(rows,side='after'){
  let total=0,visible=0,kept=0,error=0,rms=0,depth=0,angle=0
  const counts={samples:rows.length,matched:0,missing:0,reversed:0,lost:0,overshot:0}
  for(const row of rows){
    const m=compare(row,side),amount=Math.abs(row.expected.h)
    total+=amount
    if(m.kind==='missing'){counts.missing++;continue}
    counts.matched++
    if(m.kind!=='matched')counts[m.kind]++
    kept+=m.kept;visible+=amount;error+=m.error;rms+=m.rms;depth+=m.depth;angle+=m.angle
  }
  const mean=sum=>round(sum/counts.matched)
  return {...counts,retained:round(kept/total),matchedRetention:round(kept/visible),
    meanAbsErrorMm:mean(error),meanProfileRmsMm:mean(rms),meanDepthErrorMm:mean(depth),meanAngleDeg:mean(angle)}
}

function summarize(rows,paired){
  const out=stats(rows)
  if(paired){
    const both=rows.filter(r=>r.before&&r.after)
    out.baseline=stats(rows,'before')
    out.common={samples:both.length,before:stats(both,'before').retained,after:stats(both).retained}
  }
  return out
}
function deviation(row){
  const {kind,error}=compare(row,'after')
  return {region:row.region,kind,pointMm:row.point.toArray().map(round),view:row.view,
    screenDirection:row.direction.map(round),triangle:row.triangle,expectedMm:round(row.expected.h),
    measuredMm:round(row.after?.h),errorMm:row.after?round(error):null,reviewGapMm:round(error)}
}

export function measureRelief({bvh,data,rig,positions,mask,baselinePositions,
  parts=headParts(data,rig),scan,onStep=()=>{}}){
  const {outer,regions,hidden}=parts,base=baselinePositions??positions
  if(!mask?.length||base?.length!==3*mask.length||positions?.length!==base.length||
    !mask.every(v=>Number.isFinite(v)&&v>=0&&v<=1)||!base.every(Number.isFinite)||!positions.every(Number.isFinite))
    throw Error('Expected matching skin mask and finite head positions in millimetres.')
  if(!outer?.length||outer.length%3||hidden?.length!==outer.length/3||regions?.length!==hidden.length||
    !outer.every(i=>Number.isInteger(i)&&i>=0&&i<mask.length))throw Error('Mismatched skin topology.')
  const source=bvh.geometry,ref=meshOf(base,outer),candidate=meshOf(positions,outer)
  onStep('Sampling visible ridges and hollows…')
  const {p,t,flags}=scan??classifyScan(bvh)
  if(t!==source.index.array||p!==source.attributes.position.array||flags?.length!==p.length/3)
    throw Error('Scan classification belongs to a different mesh.')
  const valid=new Uint8Array(t.length/3),skin=new Uint8Array(outer.length/3)
  for(let f=0,k=0;f<valid.length;f++,k+=3)valid[f]=+!(flags[t[k]]|flags[t[k+1]]|flags[t[k+2]])
  for(let f=0,k=0;f<skin.length;f++,k+=3)
    skin[f]=+(!hidden[f]&&Math.min(mask[outer[k]],mask[outer[k+1]],mask[outer[k+2]])>.02)
  const project=new Float32Array(source.attributes.position.array.length),work=new Float32Array(base.length)
  const pool=[]
  for(const view of views){
    const C=camera(...view,{size,mm,ids:true,center:[0,-36,0],floorY:-155,drop:0})
    const {depth:A,faces}=render(bvh,project,C)
    const {depth:B,faces:F}=render({geometry:ref},work,C)
    const {depth:D,faces:G}=baselinePositions?render({geometry:candidate},work,C):{depth:B,faces:F}
    for(let i=0;i<A.length;i++)if(!valid[faces[i]])A[i]=NaN
    const eye=new Vector3(C.s*C.v,C.u,C.c*C.v)
    for(let y=10;y<size-10;y+=2)for(let x=10;x<size-10;x+=2){
      const i=y*size+x,f=F[i]
      if(!skin[f]||!(Math.abs(A[i]-B[i])<9))continue
      const axis=normal(A,i),n=normal(B,i)
      if(!(axis.z>.55&&n.z>.4&&axis.dot(n)>.45))continue
      let best=.22,direction
      for(const axis of axes){
        const [u,v]=axis
        const a=u*radius/mm,b=v*radius/mm
        const relief=Math.abs(.5*(depth(A,x-a,y-b)+depth(A,x+a,y+b))-A[i])
        if(relief>best){best=relief;direction=axis}
      }
      if(!direction)continue
      const expected=profile(A,x,y,direction,true)
      if(!expected)continue
      const measure=M=>{
        const sample=profile(M,x,y,direction),axis=normal(M,i)
        if(sample&&axis.z>.05&&Math.abs(M[i]-A[i])<9)return {...sample,axis,depth:M[i]}
      }
      pool.push({point:C.world(x,y,A[i]),direction,view,eye,region:regions[f],axis,depthMm:A[i],
        triangle:G[i]<0?null:Array.from(outer.subarray(3*G[i],3*G[i]+3)),expected,score:Math.abs(expected.h)*axis.z**2,
        before:baselinePositions?measure(B):undefined,after:skin[G[i]]?measure(D):undefined})
    }
  }
  // Suppress duplicate observations in world space. A ray crossing two
  // layers is ambiguous, even when its foremost surface looks reliable.
  pool.sort((a,b)=>b.score-a.score)
  const xyz=new Float32Array(3*pool.length),used=new Uint8Array(pool.length)
  pool.forEach(({point},i)=>point.toArray(xyz,3*i))
  const near=grid(xyz,spacing),ray=new Ray(),rows=[],groups=new Map()
  let rejected=0
  for(const [i,row] of pool.entries()){
    const {point,eye,region}=row
    if(near(point.x,point.y,point.z,spacing,j=>!!used[j]))continue
    ray.origin.copy(point).addScaledVector(eye,2.5);ray.direction.copy(eye).negate()
    const hits=bvh.raycast(ray,DoubleSide,0,5)
    if(!hits.length||hits.some(h=>!valid[h.faceIndex]||Math.abs(h.distance-2.5)>.04||h.face.normal.dot(eye)<.25)){
      rejected++;continue
    }
    used[i]=1;rows.push(row)
    if(!groups.has(region))groups.set(region,[])
    groups.get(region).push(row)
  }
  const report=group=>summarize(group,!!baselinePositions)
  return {views,eligible:pool.length,rejected,duplicates:pool.length-rejected-rows.length,spacingMm:spacing,chordMm:radius*2,
    convention:'Registered mm. Positive hollows, negative ridges. Screen directions use right and down. Views use yaw and tilt in degrees.',
    retention:'Clipped signed ratio weighted by absolute scan relief. Missing samples contribute zero. matchedRetention excludes missing samples.',
    thresholds:{...thresholds},
    overall:report(rows),ridges:report(rows.filter(r=>r.expected.h<0)),hollows:report(rows.filter(r=>r.expected.h>0)),
    regions:Object.fromEntries([...groups].map(([name,items])=>[name,report(items)])),
    worst:rows.map(deviation).filter(r=>r.reviewGapMm>0).sort((a,b)=>b.reviewGapMm-a.reviewGapMm).slice(0,16)}
}

// Standalone quality report. Baking can reuse measureRelief directly with
// the registered BVH, its scan classification and the posed wearer.
const usage=`node scripts/precision/normal-detail/relief.mjs PROJECT.humanoit SCAN.glb
  --registration FROZEN.json --out NEW_PRIVATE_FOLDER
  [--baseline BEFORE.humanoit] [--options MASK.json] [--turn 270]

Use the same registration, wearer, baseline and mask across trials. The
baseline determines the visible sampling set. Retention weights by absolute
scan relief and counts missing profiles as zero. Positive means a hollow.
Treat large deviations as review locations. A scan may contain artifacts.`
export async function reliefCLI(args,say=()=>{}){
  const {parseArgs}=await import('node:util')
  const text={type:'string'}
  const {positionals,values}=parseArgs({args,allowPositionals:true,options:{
    registration:text,out:text,options:text,turn:text,baseline:text,help:{type:'boolean'}
  }})
  if(values.help){say(usage);return}
  if(positionals.length!==2||!values.registration||!values.out)throw Error(usage)
  const {denseInputs}=await import('../fit-dense.mjs')
  const {digest,loadWearer,neutral,privateProject}=await import('../dense-project.mjs')
  const {denseMask}=await import('../../../src/precision/solve/dense-mask.js')
  const {readDenseOptions,denseMaskOptions}=await import('../../../src/precision/solve/dense-options.js')
  const {readDenseRegistration}=await import('../../../src/precision/solve/dense-registration.js')
  const {targetSurface,point}=await import('../../../src/precision/solve/surface.js')
  const {HEAD}=await import('../../../src/head/archive.js')
  const flags=[...positionals]
  for(const key of ['registration','out','turn','options'])if(values[key]!==undefined)flags.push('--'+key,values[key])
  const spec=denseInputs(flags),{frame}=spec
  async function load(file){
    const info=statSync(file)
    if(!info.isFile()||info.size>256e6)throw Error('Choose a project file of at most 256 MB.')
    const bytes=readFileSync(file),{data,rig,pose,doc,offset}=await loadWearer(privateProject(bytes))
    const alignment=readDenseRegistration(frame.registration,{...frame,offset})
    const head=neutral(doc.head),base=pose(head).slice(),positions=new Float32Array(3*HEAD)
    for(let i=0;i<HEAD;i++)point(base,i).toArray(positions,3*i)
    return {data,rig,head,base,positions,alignment,offset,sha:digest(bytes)}
  }
  const current=await load(spec.source),before=values.baseline?await load(values.baseline):null
  if(before&&before.offset.some((v,i)=>Math.abs(v-current.offset[i])>1e-5))
    throw Error('Baseline and candidate use different wearer frames.')
  const {data,rig,head,base}=before??current
  const mask=denseMask({data,rig,head,positions:base,...denseMaskOptions(rig,head,readDenseOptions(spec.options))})
  if(!mask.some(Boolean))throw Error('No active skin in the dense mask.')
  const bvh=targetSurface(spec.geometry,current.alignment,true)
  const result=measureRelief({bvh,data,rig,mask,positions:current.positions,baselinePositions:before?.positions,onStep:say})
  const report={projectSha256:current.sha,baselineSha256:before?.sha,scanSha256:frame.sha256,
    maskSha256:digest(mask),turn:frame.turn,registration:current.alignment,...result}
  spec.create()('report.json',JSON.stringify(report,null,2)+'\n')
  return report
}

if(process.argv[1]&&import.meta.url===pathToFileURL(realpathSync(process.argv[1])).href){
  reliefCLI(process.argv.slice(2),message=>console.error(message)).then(report=>{
    if(report)console.log(JSON.stringify(report.overall))
  }).catch(error=>{console.error(error.message);process.exitCode=2})
}

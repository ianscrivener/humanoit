// A fixed-light diagnostic. Nothing is applied to a project. Only the
// native tint uniforms in the detached figure are probed, then restored.
import {meshFromFrame} from '../skin-transfer/mesh.mjs'
import {rasterize,readHit} from '../skin-transfer/projection.mjs'
import {hashes,loadPacket,normalInvariant} from '../render-lab/packet.mjs'
import {sameReplayInputs,normalStatus} from '../render-lab/normal-score.mjs'
import {parityStats} from '../render-lab/confidence.mjs'
import {probes} from '../render-lab/response.mjs'
import {linearY} from '../render-lab/fit.mjs'
import {band,delta,estimate,ratios,score,tint} from './chroma.mjs'
import {sealColumns} from './seam.mjs'

const labels=['upper','lower'],names=['front','left']
const directions=[[.16,0],[0,.16]]
const colors=look=>[look.lipColor,look.lipLowerColor]
const safe=p=>p.meanByte<=.35&&p.changedFraction<=.005

export function lipSamples(mesh,view,k,images){
  const {photo,camera,width,height,exclude}=view,ray=rasterize(mesh,camera,width,height)
  const {lit,noShadow,specular,noScatter}=images,rows=[],hit={},excluded={}
  const seal=sealColumns(mesh,ray,view,lit[k])
  for(let i=0;i<ray.triangle.length;i++){
    if(!readHit(mesh,ray,i,hit))continue
    const which=band(hit)
    if(which<0)continue
    const j=i*4,a=linearY(photo,i),b=linearY(lit[k],i)
    const problem=a<.018||b<.018||a>.86||b>.86||photo[j+3]!==255?'exposure':
      !seal.accept(i,which)?'seal':exclude[i]&32?'hair':exclude[i]&16?'alignment':
      exclude[i]&64?'unknown':
      Math.abs(linearY(noShadow[k],i)-b)>.08*b?'shadow':
      linearY(specular[k],i)>.14*b?'specular':
      Math.abs(linearY(noScatter[k],i)-b)>.22*b?'scattering':null
    if(problem){excluded[problem]=(excluded[problem]??0)+1;continue}
    const base=ratios(lit[k],j),target=ratios(photo,j)
    // Whole 3 mm strips are reserved on the front. All profile pixels
    // are reserved independently. No image-space warp or tint sampling
    // from the dark seal, the teeth, or the skin immediately outside.
    rows.push({k,which,j,base,target,goal:delta(target,base),ev:Math.log2(a/b),
      triangle:ray.triangle[i],u:ray.u[i],v:ray.v[i],x:hit.x,y:hit.y,z:hit.z,
      facing:hit.facing,roll:hit.band,quality:(view.confidence?.[i]??255)/255,
      reserve:k===1||Math.floor(hit.x/3)%3===0})
  }
  return {rows,excluded,seal:seal.report,ray,camera}
}

export async function measureLipColor(ctx,{front,side,baseline,packet}){
  if(!import.meta.env?.DEV||!['localhost','127.0.0.1','[::1]'].includes(location.hostname))
    throw Error('Use a local QA editor')
  const {s,body,model}=ctx,source=await loadPacket(packet)
  if(!baseline.gates.alignment||!baseline.gates.sss||!baseline.gates.shader||!baseline.gates.shadow)
    throw Error('Verify both cameras, skin scattering and shadow response before measuring lip color')
  const {reviewFrame}=await import('../../../src/automation/review-capture.js')
  const {nativeScene}=await import('../render-lab/native.mjs')
  const frame=reviewFrame(ctx,'head'),ids=await hashes(ctx,frame,front,side)
  const invariant=await normalInvariant(ctx),scene=await nativeScene(ctx,frame)
  try{
    sameReplayInputs(baseline,source,ids,scene.cameras,invariant,{allowMapped:true})
    const normal=normalStatus(scene.overrides,s,scene.scatterPass)
    const mesh=meshFromFrame(body,frame),cameras=names.map(n=>source[n].camera)
    const draw=(rig,size,options)=>scene.draw(rig,size,{...options,cameras})
    const {settings,dimensions}=baseline
    const pair=opts=>draw(settings,dimensions,opts)
    const original=pair({withoutNormal:!baseline.normalBase?.hasMap})
    const parity=names.map((n,k)=>parityStats(original[k],source[n].render))
    if(!parity.every(safe))throw Error('Wrong comparison lights, anatomy or skin')
    const images=probes(draw,settings,dimensions)
    const sets=names.map((n,k)=>lipSamples(mesh,source[n],k,images))
    const rows=sets.flatMap(s=>s.rows),start=colors(s.look)
    const measured={normal,parity,excluded:sets.map(s=>s.excluded),seal:sets.map(s=>s.seal)}
    const proposed=start.slice()
    for(const [n,name] of labels.entries()){
      const samples=rows.filter(row=>row.which===n&&!row.reserve)
      const trials=directions.map(d=>[-1,1].map(sign=>{
        const lipTints=start.slice()
        lipTints[n]=tint(start[n],d.map(x=>x*sign))
        return pair({only:0,lipTints})[0]
      }))
      for(const row of samples){
        const [red,blue]=trials.map(([minus,plus])=>delta(ratios(plus,row.j),ratios(minus,row.j)).map(v=>v/.32))
        Object.assign(row,{red,blue})
      }
      const change=estimate(samples)
      if(change)proposed[n]=tint(start[n],change)
      measured[name]={training:samples.length,logChroma:change,visible:rows.filter(s=>s.which===n).length}
    }
    const trial=pair({lipTints:proposed}),replay=pair()
    if(!replay.every((p,k)=>safe(parityStats(p,images.lit[k]))))throw Error('Original lip tint was not restored')
    if(s!==ctx.s||body!==ctx.body||model!==ctx.model||ctx.loading||ctx.pending)throw Error('Project changed during lip measurement')
    for(const row of rows)row.err=delta(row.target,ratios(trial[row.k],row.j))
    const validation={}
    for(const [n,name] of labels.entries()){
      const part=rows.filter(row=>row.which===n)
      const [front,left]=names.map((_,k)=>score(part.filter(row=>row.reserve&&row.k===k)))
      const supported=measured[name].training>=24&&[front,left].every(r=>r.count>=12&&r.before-r.after>.01&&r.improved>r.count*.55)
      validation[name]={front,left,supported}
    }
    let local
    if(baseline.ready&&baseline.normalBase?.hasMap){
      const {solveLipChroma}=await import('./solve.mjs')
      const passes=Object.fromEntries(names.map((name,k)=>[name,
        Object.fromEntries(Object.entries(images).map(([n,p])=>[n,p[k]]))]))
      const solution=await solveLipChroma({mesh,lab:source,passes,draw})
      local=solution.report
      if(s!==ctx.s||body!==ctx.body||model!==ctx.model||ctx.loading||ctx.pending)
        throw Error('Project changed during lip response measurement')
    }
    return {diagnosticOnly:true,gates:baseline.gates,hashes:ids,measured,validation,local}
  }finally{scene.dispose()}
}

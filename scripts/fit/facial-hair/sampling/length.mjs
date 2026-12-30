import {Vector3} from 'three'
import {encodeLengths,decodeLengths} from '../../../../src/portrait/strand-lengths.js'
import {fiberState} from '../../../../src/portrait/fiber-light.js'
import {resolvePipeline} from '../../../../src/studio/preview-pipelines.js'
import {groomMismatch,groomTopology} from '../../../../src/portrait/fiber-recipe.js'
import {projector} from './project.mjs'

// Apply registered density to the shaft once, independently of the stable
// probability already chosen by the groom. Weak evidence fades to no edit.
export function multiplier(hit,factor){
  if(!hit?.confidence)return 1
  const {amount,confidence}=hit
  const request=factor*amount
  if(!(amount>=0&&amount<=1&&confidence>=0&&confidence<=1&&request>=0&&request<=2))
    throw Error('Invalid strand length request.')
  return 1+confidence*(request-1)
}

export function fitLengths({ctx,frame},figure,lab,fields,settings){
  const {body,s}=ctx,{look}=s
  if(!look.faceGroomPhoto||groomMismatch(look,body)||look.fiberRecipe?.topology!==groomTopology(body))
    throw Error('Length changes require a groom fitted to this exact face topology.')
  const lengths={...look.faceGroomPhoto.lengths},summary={},ids={},requested={}
  const project=projector({positions:frame.positions,index:body.triangles},lab.front,lab.report.alignment[0])
  for(const [layer,name] of Object.entries({brow:'Fitted brow fibers',beard:'Beard',mustache:'Mustache'})){
    const field=fields[layer==='brow'?'brow':'beard']
    if(!field)continue
    const {roots,shavedRoots}=figure.group.getObjectByName(name).userData.faceFibers
    ids[layer]=[...roots,...shavedRoots].map(r=>r.id)
    if(layer==='mustache')continue
    if(lengths[layer])throw Error('Start from the density baseline, before length modulation.')
    const rows=[]
    requested[layer]=new Map()
    let observed=0,shorter=0,longer=0
    for(const root of roots){
      const hit=project(root,field)
      if(!hit?.confidence)continue
      observed++
      const k=multiplier(hit,settings.factor)
      // An active manually directed guide may sit in measured bare skin.
      // Report it instead of silently shaving or removing the strand.
      if(!k)throw Error('An existing strand has zero requested length. Resolve the conflicting density field.')
      if(k===1)continue
      rows.push([root.id,k])
      requested[layer].set(root.id,k)
      shorter+=+(k<1);longer+=+(k>1)
    }
    if(!observed)throw Error('No measured '+layer+' hairs.')
    if(rows.length)lengths[layer]=encodeLengths(layer,rows)
    summary[layer]={strands:roots.length,observed,unknown:roots.length-observed,shorter,longer}
  }
  const photo={...look.faceGroomPhoto}
  if(Object.keys(lengths).length)photo.lengths=lengths
  return {patch:{faceGroomPhoto:photo},summary,ids,requested}
}

function arcs(figure){
  figure.group.updateMatrixWorld(true)
  const mesh=figure.group.getObjectByName('Fitted brow fibers')
  fiberState(mesh)?.pose?.sync()
  const {points,roots,segments}=mesh.userData.faceFibers
  const lengths=new Map(),a=new Vector3(),b=new Vector3()
  for(const [i,{id}] of roots.entries()){
    const base=3*i*(segments+1)
    a.fromArray(points,base).applyMatrix4(mesh.matrixWorld)
    let length=0
    for(let j=1;j<=segments;j++){
      b.fromArray(points,base+3*j).applyMatrix4(mesh.matrixWorld)
      length+=1000*a.distanceTo(b)
      a.copy(b)
    }
    lengths.set(id,length)
  }
  return lengths
}

// The brow tracer walks a curved neutral surface. Binding those knots to a
// fitted head stretches some arcs more than others. Invert that response
// once, while fitting. Every trial starts with the same baseline strand.
export function correctBrowArcs({ctx,frame},figure,{patch,requested,summary},before,reviewLook){
  const photo=patch.faceGroomPhoto
  if(!photo.lengths?.brow)return
  const desired=new Map([...requested.brow].map(([id,k])=>[id,before.get(id)*k]))
  const best=new Map(),history=[]
  for(let step=0;step<8;step++){
    const scales=decodeLengths('brow',photo.lengths.brow).scales
    const look={...ctx.s.look,faceGroomPhoto:{...photo,lengths:{...photo.lengths}}}
    figure.update(frame,resolvePipeline(reviewLook(look,'head')).look)
    const actual=arcs(figure),next=[]
    let peak=0,remaining=0
    for(const [id,target] of desired){
      const found=actual.get(id),gain=scales.get(id),delta=Math.abs(target-found)
      if(!(found>0&&gain>0&&target>0))throw Error('Brow arc calibration lost a strand.')
      if(!best.has(id)||delta<best.get(id).delta)best.set(id,{gain,delta})
      peak=Math.max(peak,delta)
      const good=delta<.0005+.0001*target
      if(!good)remaining++
      next.push([id,good?gain:Math.min(2,gain*target/found)])
    }
    history.push({remaining,peakMm:peak})
    if(!remaining)break
    photo.lengths.brow=encodeLengths('brow',next)
  }
  photo.lengths.brow=encodeLengths('brow',[...best].map(([id,row])=>[id,row.gain]))
  summary.brow.calibration=history
}

// Check the resulting arcs after a real editor reload. These are measured
// in the posed review frame, not inferred from nominal length controls.
export function checkLengths(result,settings){
  const stats={}
  for(const [layer,rows] of Object.entries(result)){
    const bins=Array.from({length:5},()=>({count:0,beforeMm:0,afterMm:0}))
    const selected=layer!=='mustache'
    let n=0,retained=0,peakMm=0,meanMm=0
    for(const r of rows){
      if(r.active!==r.previousActive)throw Error('Length change affected the '+layer+' roster.')
      if(!r.active)continue
      const {previousLengthMm:before,lengthMm:after,sample:amount,observedConfidence:confidence}=r
      const ratio=selected?multiplier({amount,confidence},settings.factor):1
      const delta=Math.abs(after-before*ratio)
      const fixed=!selected||!confidence
      if(!(before>0&&after>0&&delta<=(fixed ? .0005 : .005+.001*before)))
        throw Error('Unexpected measured '+layer+' arc at root '+r.id+'. Check the requested range and cut limits.')
      peakMm=Math.max(delta,peakMm)
      meanMm+=delta;n++
      if(fixed){retained++;continue}
      if(confidence<.7)continue
      const bin=bins[Math.min(4,Math.floor(amount*5))]
      bin.count++;bin.beforeMm+=before;bin.afterMm+=after
    }
    for(const bin of bins)if(bin.count){
      bin.beforeMm/=bin.count;bin.afterMm/=bin.count
    }
    stats[layer]={n,retained,peakMm,meanMm:meanMm/Math.max(n,1),bins}
  }
  return stats
}

export function checkContacts(previous,next){
  function compare(before,after,label){
    const known=new Set(before)
    for(const id of after)if(!known.has(id))
      throw Error('A new '+label+' contact appeared at strand '+id+'. Recheck the cut before saving.')
  }
  for(const [layer,ids] of Object.entries(next.piercing))
    compare(previous.piercing[layer],ids,layer+' shaft')
  for(const key of ['lid','lip','lowerLip'])compare(previous[key].ids,next[key].ids,key)
}

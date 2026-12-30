import {random} from '../portrait/surface.js'
import {controlCatalog,setControls} from './controls-catalog.js'
import {CommandError} from './errors.js'

const proposals=new WeakMap()
export function cleanup(ctx){proposals.delete(ctx)}

// Shared factors keep related features moving together. Let the native
// body fitter infer circumferences instead of pinning every measurement.
export function variationPlan(catalog,pins,{seed,strength,scope,keep,ranges}){
  const rand=random(seed)
  const noise=()=>rand()+rand()-1
  const breadth=noise(),height=noise(),build=noise(),muscle=noise()
  const held=new Set(keep),changes=[],anchors=[]
  function control(id){
    const c=catalog.get(id)?.info
    if(!c||c.readOnly||!Number.isFinite(c.value))
      throw new CommandError('Unknown or locked variation control: '+id+'. List controls first.')
    return c
  }
  const enabled=id=>scope==='both'||id.startsWith(scope+'.')
  for(const id of held)control(id)
  for(const [id,[lo,hi]] of Object.entries(ranges)){
    if(!enabled(id)||held.has(id))throw new CommandError('Range conflicts with keep or scope: '+id)
    const c=control(id)
    if(lo>hi||lo<c.min||hi>c.max)throw new CommandError('Use ascending bounds within the slider range: '+id)
  }
  function add(id,factor,span=1){
    if(!enabled(id)||held.has(id))return
    const c=catalog.get(id)?.info,range=ranges[id]
    if(!range&&(!c||c.readOnly||!Number.isFinite(c.value)||id.startsWith('body.')&&pins[id.slice(5)]!=null))return
    const {min,max,value:expected,step}=c
    if(!range&&(expected<min||expected>max))return
    const [lo,hi]=range??[min,max]
    const low=Math.ceil(lo/step-1e-8),high=Math.floor(hi/step+1e-8)
    if(low>high)throw new CommandError('No slider step inside the requested range: '+id)
    const start=Math.max(lo,Math.min(hi,expected))
    const target=range?lo+(hi-lo)*(factor+1)/2:expected+span*factor
    const ticks=Math.max(low,Math.min(high,Math.round((start+strength*(target-start))/step)))
    const value=Number((ticks*step).toFixed(6))
    if(value!==expected)changes.push({id,value,expected})
    else if(range&&id.startsWith('body.')&&pins[id.slice(5)]==null)anchors.push({id,value,expected})
  }
  const body={'body.0':[height,11],'body.28':[noise(),.8],'body.29':[muscle,1.2],'body.27':[build,1.35]}
  for(const [id,[factor,span]] of Object.entries(body))add(id,factor,span)
  // Use the change in the actual targets, including requested bounds, for
  // facial fullness and jaw shape. Kept or pinned scores contribute no delta.
  function shift(id,span,fallback){
    const change=changes.find(c=>c.id===id)
    return change?Math.max(-1,Math.min(1,(change.value-change.expected)/(span*strength))):scope==='face'?fallback:0
  }
  const mass=shift('body.27',1.35,build),power=shift('body.29',1.2,muscle)
  const length=noise(),nose=noise(),lip=noise(),arch=noise()
  const shape={
    faceWidth:.6*breadth+.4*mass,temples:.65*breadth+.35*noise(),forehead:.65*length+.35*noise(),
    cheekVolume:.8*mass+.2*noise(),cheekbone:.45*breadth+.55*noise(),cheekHeight:noise(),
    jawWidth:.45*breadth+.35*power+.2*mass,chinWidth:.6*breadth+.4*noise(),chinLength:.6*length+.4*noise(),
    browHeight:arch,browArch:.35*arch+.65*noise(),eyeSpace:.55*breadth+.45*noise(),eyeTilt:noise(),
    noseWidth:.4*breadth+.6*noise(),noseLength:.5*length+.5*nose,bridge:nose,noseDepth:.5*nose+.5*noise(),
    mouthWidth:.55*breadth+.45*noise(),upperLip:lip,lowerLip:.7*lip+.3*noise()
  }
  for(const [key,factor] of Object.entries(shape)){
    const id='face.'+key
    add(id,factor,38)
  }
  for(const id of Object.keys(ranges).sort()){
    if(!Object.hasOwn(body,id)&&!Object.hasOwn(shape,id.slice(5)))add(id,noise())
  }
  if(!changes.length&&!anchors.length){
    if(scope==='body'&&Object.keys(body).every(id=>pins[id.slice(5)]!=null||held.has(id)))
      throw new CommandError('Height, fat, sex and muscle are pinned or kept. Remove a keep or specify a range for a pin you want to vary.')
    throw new CommandError('No editable values changed. Increase strength or adjust keep, scope or ranges.')
  }
  // An unpinned tape drifts when its neighbours are fitted. Record its
  // current target explicitly so the user sees every pin before applying.
  if(anchors.length||changes.some(c=>c.id.startsWith('body.')))for(const id of held){
    if(!id.startsWith('body.')||pins[id.slice(5)]!=null)continue
    const {value,min,max}=control(id)
    if(value<min||value>max)throw new CommandError('Cannot pin a measurement outside its slider limits: '+id)
    anchors.push({id,value,expected:value})
  }
  return {changes,anchors}
}

function checkEditor(ctx){
  if(ctx.s.engine!=='epic'||!ctx.body.head||ctx.s.rig||ctx.fixed)
    throw new CommandError('Choose an editable Creator character without an animation rig.')
  if(ctx.motion?.active||ctx.motion?.dynamic||ctx.motion?.loading||ctx.motion?.baking||ctx.footLift?.active||
    ctx.dom?.references?.active||ctx.clothing?.pattern||ctx.bodyPreview||ctx.model.blendPreview||ctx.model.preview||
    ctx.drawnDentalPose||ctx.model.head?.inspectTeeth||ctx.model.rest?.head?.inspectTeeth)
    throw new CommandError('Pause playback and return to the character before previewing a variation.')
}

function check(ctx,item,guard){
  guard()
  checkEditor(ctx)
  if(item.s!==ctx.s||item.origin!==ctx.origin||item.body!==ctx.body||item.edit!==ctx.undo?.at(-1)||
    item.key!==JSON.stringify(ctx.snapshot()))
    throw new CommandError('The character changed. Preview a fresh variation before applying.')
}

export async function run(ctx,name,args,{guard,signal,progress}){
  guard()
  checkEditor(ctx)
  if(name==='humanoit_apply_variation'){
    const item=proposals.get(ctx)
    if(!item||item.proposal!==args.proposal)throw new CommandError('Use the latest variation proposal in this session.')
    check(ctx,item,guard)
    cleanup(ctx)
    return setControls(ctx,item.batch,{resetFit:item.measure})
  }
  const {variationPreview}=await import('./variation-preview.js')
  return propose(ctx,args,{guard,signal,progress},variationPreview)
}

export async function propose(ctx,args,{guard,signal,progress},preview){
  guard()
  checkEditor(ctx)
  const state=ctx.snapshot()
  const item={s:ctx.s,origin:ctx.origin,body:ctx.body,edit:ctx.undo?.at(-1),key:JSON.stringify(state)}
  const {changes,anchors}=variationPlan(controlCatalog(ctx),state.targets,args)
  const batch=[...changes,...anchors]
  const measure=batch.some(c=>c.id.startsWith('body.'))
  const verify=()=>check(ctx,item,guard)
  progress('Previewing body and face…')
  const image=await preview(ctx,state,batch,measure,signal,verify)
  verify()
  const proposal=crypto.randomUUID()
  proposals.set(ctx,{...item,batch,measure,proposal})
  return {proposal,seed:args.seed,changes,anchors,image}
}

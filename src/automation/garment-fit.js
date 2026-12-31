import {garmentUniforms} from '../clothing/shader.js'
import {capture} from './controls.js'
import {contributes} from './garment-capture.js'
import {CommandError} from './errors.js'
import {versionOf} from './outfit.js'

const legend='Panel statistics count each displayed vertex once per panel. Strain uses the strongest signed edge change from the arranged rest shape, interpolated onto the display mesh. Blue compresses, teal is neutral and yellow to red stretches. Contact estimates unsigned body proximity from blue (0 at ≥10 mm) to red (1 at ≤5 mm). nearFraction counts values ≥0.5. This cannot measure pressure, penetration or inter-layer contact.'
const unavailable=()=>new CommandError('No live fit data for this layer. Show the sewn garment and wait for its mesh to load.')

// Read the same interpolated attributes used by the fabric shader. The
// display mesh includes edge midpoints and crease copies. Counting index
// entries instead would give more weight to vertices with more neighbours.
function inspectPanels(mesh,item){
  const {geometry,material}=mesh
  const {index,groups,attributes:{position,strain,contact}}=geometry
  if(!index||!position||position.count!==strain?.count||position.count!==contact?.count||
    groups.length!==item.pattern.panels.length+(item.pattern.buttons?.length?1:0))throw unavailable()
  const visited=new Uint8Array(position.count)
  return groups.slice(0,item.pattern.panels.length).map(({start,count,materialIndex},panel)=>{
    const mat=material[materialIndex],id=item.pattern.panels[panel].id
    const mode=garmentUniforms(mat)?.g_diagnostic
    if(!mode||!mat.visible||mat.name!==id||!count)throw unavailable()
    let min=Infinity,max=-Infinity,sum=0,total=0,peak=0,near=0,vertices=0
    for(let k=start;k<start+count;k++){
      const i=index.getX(k)
      if(visited[i]===panel+1)continue
      visited[i]=panel+1
      const value=strain.getX(i)*100,proximity=contact.getX(i)
      if(!Number.isFinite(value)||!(proximity>=0&&proximity<=1))throw unavailable()
      min=Math.min(min,value);max=Math.max(max,value);sum+=value
      total+=proximity;peak=Math.max(peak,proximity)
      if(proximity>=.5)near++
      vertices++
    }
    const report={id,vertices,strainPercent:{min,mean:sum/vertices,max},
      contact:{mean:total/vertices,max:peak,nearFraction:near/vertices}}
    return {mat,mode,previous:mode.value,transparent:mat.transparent,depthWrite:mat.depthWrite,report}
  })
}

export function run(ctx,name,{id,version,map,...view},options){
  const {s,clothing,motion,stage}=ctx
  if(name!=='humanoit_garment_fit_map')throw new CommandError('Unknown garment fit command.')
  if(versionOf(ctx)!==version)throw new CommandError('Outfit changed. Read humanoit_list_outfit again.')
  const item=s.wardrobe?.items.find(i=>i.id===id)
  if(s.engine!=='epic'||!item?.pattern||!item.visible||s.look.clothing===false)
    throw new CommandError('Choose a visible sewn pattern from humanoit_list_outfit.')
  if(clothing.pattern||ctx.footLift?.active||motion?.active||motion?.dynamic||motion?.baking||motion?.loading||ctx.view.spin)
    throw new CommandError('Pause motion and turntable and exit Pattern or foot inspection first.')
  if(['clay','wire','rig'].includes(stage.pipeline?.id))throw new CommandError('Choose Full shading before capturing a fit map.')
  const instance=clothing.instances().find(r=>r.item===item)?.instance
  const mesh=instance?.group.children[0]
  if(!instance?.group.visible||!mesh?.visible||!mesh.isMesh||!stage.model)throw unavailable()
  const panels=inspectPanels(mesh,item)
  const baked=!!item.drape&&!!clothing.baked(id,{currentPose:true})
  const fitStatus=clothing.restStatus(id)
  // Mirror the fabric diagnostic pass, including opaque coverage for lace
  // and sheer panels. Keep the workspace overlay, other layers, drape and
  // undo state untouched. Native capture restores the camera synchronously.
  try{
    for(const {mat,mode,transparent} of panels){
      mode.value=map==='strain'?1:2
      mat.transparent=false
      mat.depthWrite=true
      if(transparent)mat.needsUpdate=true
    }
    options.progress('Capturing garment fit…')
    let visible=false
    const image=capture(ctx,view,frame=>{
      visible||=contributes(ctx,instance.group,frame)
    })
    if(!visible)throw new CommandError('The garment is obscured or outside this view. Check the framing and layers.')
    return {...image,id,version,map,baked,fitStatus,legend,panels:panels.map(p=>p.report)}
  }finally{
    for(const {mat,mode,previous,transparent,depthWrite} of panels){
      mode.value=previous
      mat.transparent=transparent
      mat.depthWrite=depthWrite
      if(transparent)mat.needsUpdate=true
    }
    stage.render()
  }
}

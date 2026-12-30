import {isRigged} from '../rig/modes.js'
import {CommandError} from './errors.js'

// Local offsets exposed by the Skeleton inspector. Keep corrective drivers,
// helpers and unsupported joints out of the editable pose vocabulary.
export const poseJoints=new Map()
for(const side of ['l','r']){
  for(const part of ['clavicle','upperarm','lowerarm','hand'])poseJoints.set(part+'_'+side,'Arm pose · '+side)
  for(const part of ['thigh','calf','foot','ball'])poseJoints.set(part+'_'+side,'Leg pose · '+side)
  for(const digit of ['thumb','index','middle','ring','pinky']){
    const links=digit==='thumb'?['01','02','03']:['metacarpal','01','02','03']
    for(const link of links)poseJoints.set(digit+'_'+link+'_'+side,'Finger pose · '+side)
  }
}
for(const joint of ['pelvis','spine_01','spine_02','spine_03','spine_04','spine_05'])poseJoints.set(joint,'Torso pose')

export function poseLocked(ctx){
  const {motion,clothing}=ctx
  return !!(isRigged(ctx.s)||motion?.active||motion?.dynamic||motion?.loading||motion?.baking||
    ctx.supports?.size||clothing?.pattern||clothing?.baking||ctx.footLift?.active)
}

function check(ctx){
  if(ctx.s.engine!=='epic'||isRigged(ctx.s))throw new CommandError('Choose an editable, unrigged Creator character to set a pose.')
  if(poseLocked(ctx))throw new CommandError('Stop motion and baking, exit Pattern and foot inspection, and release support locks.')
}

function commit(ctx,write){
  const state=ctx.s
  ctx.edit(write,'commit',{panel:true})
  if(ctx.s!==state)throw new CommandError('The editor rejected this pose. Check the current character.')
}

function translate(s,offset){
  if(!offset)return
  s.translations??={}
  if(offset.some(Boolean))s.translations.root=offset.map(mm=>mm/1000)
  else delete s.translations.root
}

export function setPose(ctx,args,options){
  check(ctx)
  if(args.source)return keepFrame(ctx,args,options)
  const rotations=Object.entries(args.rotations??{})
  for(const [name] of rotations){
    if(!poseJoints.has(name)||ctx.body.jointNames&&!ctx.body.jointNames.includes(name))
      throw new CommandError('Unknown pose joint. Query pose. in humanoit_list_controls for supported names.')
  }
  commit(ctx,s=>{
    s.angles??={}
    for(const [name,v] of rotations){
      if(v.some(Boolean))s.angles[name]=v.slice()
      else delete s.angles[name]
    }
    translate(s,args.rootOffsetMm)
  })
  return {applied:true,joints:rotations.length}
}

// Use the same retargeting and editable channels as Animation → Keep this
// frame. No file, player or imported geometry is attached to the project.
async function keepFrame(ctx,{source,frame=0,rootOffsetMm},{guard,progress,files}){
  if(!files)throw new CommandError('Allow project files to load an animation from Projects.')
  const {s,origin,model,body}=ctx
  const {projectStore:store}=await import('../app/project-catalog.js')
  if(!store||store.connected===false)throw new CommandError('Authorize a Projects folder first.')
  const folder=store.id
  function current(){
    guard()
    check(ctx)
    if(ctx.s!==s||ctx.origin!==origin||ctx.model!==model||ctx.body!==body||store.connected===false||store.id!==folder)
      throw new CommandError('The character or folder changed. Check the active project before loading a pose.')
  }
  current()
  progress('Loading pose from Projects…')
  const bytes=await store.readMesh(source,folder).then(file=>file.arrayBuffer()).catch(()=>{
    throw new CommandError('Choose a self-contained animated GLB up to 256 MB in Projects.')
  })
  current()
  const [{readMotion},{animateIdentity}]=await Promise.all([import('../motion/external.js'),import('../motion/frame.js')])
  const clip=await readMotion(bytes,source).catch(()=>{
    throw new CommandError('Choose a self-contained GLB with a MetaHuman, Mixamo or SOMA skeletal animation.')
  })
  current()
  if(frame>=clip.frames)throw new CommandError('Choose a frame from 0 to '+(clip.frames-1)+' at '+clip.fps+' fps.')
  const time=Math.min(clip.length,frame/clip.fps)
  const actor=animateIdentity(ctx.runtime?.root??body,model,s,clip,{faceTrack:false})
  actor.pose(time,true)
  // Reject malformed samples and root travel outside the saved project
  // limits before they can replace a valid pose.
  if(!actor.channels.every((v,i)=>Number.isFinite(v)&&(i%9<3?Math.abs(v)<=4:Math.abs(v)<=Math.PI)))
    throw new CommandError('Invalid joint motion or travel beyond four metres. Choose a different frame.')
  commit(ctx,project=>{
    actor.apply(project)
    translate(project,rootOffsetMm)
  })
  return {applied:true,joints:Object.keys(s.angles).length,frame,seconds:time}
}

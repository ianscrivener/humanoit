// A local preview owns its own pose buffers. The editable frame, DNA solve,
// extractions and undo history remain available while it plays.
import {airToes,keepAirToes} from '../dynamics/air-toes.js'
import {configure} from '../posing/poses.js'
import {digitAngles} from '../extremities/angles.js'
import {footsieSolver} from './footsie-solver.js'
import {footTestSolver} from './foot-tests.js'
import {requireFootContact} from '../extremities/foot-contact.js'
import {seatedSolver,seatedExpression} from './sitting.js'
import {softBodyMotion} from '../epic/soft-body.js'
import {createPoser} from '../posing/index.js'
import {normals} from '../math/mesh.js'
import {localNormals} from '../extremities/local-normals.js'
import {HEAD} from '../head/archive.js'
import {facePlayer} from './face-player.js'
import {faceSample,performanceSettings} from '../head/performance.js'
import {digitControls} from '../extremities/controls.js'
import {applyLowerLeg,finishKnees} from '../extremities/lower-leg.js'
import {createRetargeter} from './retarget.js'

// facePlayer only writes the HEAD prefix. Include the welded seam and all
// its incident faces in the original order. Share only the topology and
// synchronous scratch work, never the actor's normals.
const facePatches=new WeakMap()
function faceNormals(positions,triangles,shades){
  let patch=facePatches.get(triangles)
  if(!patch){
    patch=localNormals(positions.length/3,triangles,[Array.from({length:HEAD},(_,i)=>({i}))])
    facePatches.set(triangles,patch)
  }
  patch(positions,shades,shades)
}

export function animateIdentity(body,model,s,clip,{bodyTrack=true,faceTrack=true,captureLocal=false,ground=!clip.external,retargeter=createRetargeter}={}){
  const bodyMoves=!!clip.body&&bodyTrack
  if(bodyMoves&&(clip.footTest||clip.footsie||clip.seated))requireFootContact(body,s.engine,{motion:true})
  const face=!clip.footTest&&(!clip.external||clip.face)&&faceTrack&&facePlayer(body,model,performanceSettings(s),bodyMoves)
  const sample=clip.sampler({rig:body})
  const expression=clip.seated&&face&&seatedExpression(body.head.rawControls)
  const rig=bodyMoves?createPoser({...body,...model.skin,poseSkin:null}):null
  const convert=bodyMoves&&!clip.footTest?(clip.external?clip.bind(body,model.rest):retargeter(body,model.rest)):null
  const seated=bodyMoves&&clip.seated&&seatedSolver(body,model,s,rig,convert,sample)
  const capture=seated||(bodyMoves&&clip.footsie&&footsieSolver(body,model,s,rig,convert,sample))||
    (bodyMoves&&clip.footTest&&footTestSolver(body,model,s,rig,clip))
  const d=new Float64Array(body.jointNames.length*9)
  const shades=new Float32Array(model.positions.length)
  let frame,at,hasFace,faceTopology
  const relax=bodyMoves&&!capture&&!captureLocal&&airToes(body,model,s.digits)
  const physics=bodyMoves?softBodyMotion(body,model.rest):null
  // Only for callers that always run the body solver. A capture's own
  // contacts and the editor's retained pose must still see a complete leg.
  function forDynamics(time,seek=false){return samplePose(time,seek,true)}
  function pose(time,seek=false){return samplePose(time,seek,false)}
  function samplePose(time,seek,defer){
    const keys=sample(time)
    const raw=face&&faceSample(keys?.raw,model.head.raw)
    if(expression&&raw)expression(raw,time,clip.length)
    const surface=raw&&face(raw,0)
    hasFace=!!surface
    let current
    if(bodyMoves){
      d.fill(0)
      if(clip.external)convert(time,d)
      else if(!capture)convert(keys.rotations,keys.translations,d)
      const rest=surface?{...model.rest,...surface}:model.rest
      const options={channels:d,clearance:false,ground,captureLocal,correctives:s.correctives,detail:s.custom?s.detail:null}
      const result=capture?capture(keys,rest,d,options):rig(rest,'a',options)
      physics?.apply(result,time,seek)
      // Optional, normalised contact cues, one per foot, separate from
      // support. Do not retain a cue on a reused poser buffer.
      current={...model,...result,footPressure:result.footPressure,seated:!!seated,planted:clip.planted,rightToe:clip.rightToe,rest,restPositions:rest.positions,head:rest.head}
      if(keys.footImpacts)current.footImpacts=keys.footImpacts
      // Face playback can replace the head buffers every sample. The lower
      // leg fit belongs to the identity, not the current expression.
      if(defer&&!capture&&!captureLocal&&!current.footsie&&!current.baked){
        current.pendingLegs=true
      }else{
        const calfMotion=applyLowerLeg(body,model.rest,current,s.digits,result.footLoads,
          result.footPressure,{time,previous:seek?null:frame?.calfMotion,replay:!seek&&time===at,settings:s.dynamics})
        if(calfMotion)current.calfMotion=calfMotion
        capture?.contact?.(current)
        current.kneeFold=finishKnees(body,model.rest,current,s.digits)
      }
      if(keys.stance!=null)current.stance=keys.stance
      if(keys.pupil!=null)current.pupil=keys.pupil
    }else current=surface?{...model,...surface}:model
    // Nothing before the body solve will read the full surface here.
    // Toe relaxation, on the other hand, needs the actual posed normals.
    if(current.pendingLegs&&!relax)current.normals=null
    else if(current!==model){
      const faceOnly=!bodyMoves&&s.look?.faceFidelity===true&&current.positions instanceof Float32Array&&shades.length>3*HEAD
      if(faceOnly&&faceTopology===body.triangles)faceNormals(current.positions,body.triangles,shades)
      else normals(current.positions,body.triangles,shades)
      current.normals=shades
      if(faceOnly)current.facePlayback=true
      faceTopology=faceOnly?body.triangles:null
    }
    if(relax)current=relax(current,true)
    at=time;frame=current
    return frame
  }
  // A frame is saved as editable joint values. Corrective joints will be
  // solved by the body engine again as the body shape changes.
  function apply(project){
    if(!frame)throw Error('Choose a preview frame first')
    if(bodyMoves){
      delete project.poseGround
      delete project.footContact
      delete project.fittedArms
      project.angles={};project.translations={};project.poseOffsets={}
      // External sequences include root height. Grounding a retained jump
      // a second time would move the entire skeleton down to the floor.
      // Sitting on the heels never writes one, so let the editor ground it.
      if((!ground||capture)&&!frame.kneel)project.keepRootHeight=true
      else delete project.keepRootHeight
      // Retain the editable toe sliders and base pose. Subtract their
      // contribution once so a retained pose never bends the toes twice.
      const channels=d.slice()
      if(capture){
        project.digits=structuredClone(frame.digits)
        if(clip.footsie&&frame.footContact){
          // Keep the heel sink already baked into the leg channels. Retain
          // the small recovery state, with editable per-side load sliders.
          project.footContact=structuredClone(frame.footContact)
          project.digits.left.padCompression=50*frame.footLoads[0]
          project.digits.right.padCompression=50*frame.footLoads[1]
        }
        const base=new Float64Array(d.length)
        const basePose=seated?'sitting':'a'
        configure(body)(base,basePose,{angles:digitAngles(project.digits,undefined,basePose)},model.rest)
        for(let i=0;i<channels.length;i++)channels[i]-=base[i]
      }
      for(const [i,name] of body.jointNames.entries()){
        const k=i*9,angles=[channels[k+3],channels[k+4],channels[k+5]].map(x=>x*180/Math.PI)
        const offset=[channels[k],channels[k+1],channels[k+2],channels[k+6],channels[k+7],channels[k+8]]
        if(angles.some(n=>Math.abs(n)>1e-8))project.angles[name]=angles
        if(offset.some(n=>Math.abs(n)>1e-10))project.poseOffsets[name]=offset
      }
      if(!capture)for(const c of digitControls)if(c.kind==='pose')for(const digits of [project.digits,project.digits.left,project.digits.right])delete digits[c.id]
      if(frame.airToePose)keepAirToes(project,frame.airToePose)
      project.pose=seated?'sitting':'a';project.amount=100
    }
    if(hasFace){
      const raw={}
      for(const [i,name] of body.head.rawControls.entries())if(frame.head.raw[i]!==0)raw[name]=frame.head.raw[i]
      project.head.expression={};project.head.rawExpression=raw
    }
  }
  return {pose,forDynamics,apply,physics,get time(){return at},get model(){return frame},get channels(){return d}}
}

// The original editor's body and face clocks are part of the saved range
// contract. In particular, a face-only track has one additional 60 Hz key.
import {Euler,Quaternion} from 'three'
import {eyeMotion,eyeChannels} from '../portrait/eye-motion.js'

const fps=30,frames=1360,length=(frames-1)/fps
const face={asset:'Idle · Face',fps:2*fps,frames:frames*2}
const body={asset:'Idle · Body',fps,frames}
export const clips={Idle:{id:'Idle',length,fps,frames,body,face}}
export const labelOfClip=id=>id
export const clipGroups=[['Built in',Object.keys(clips)]]
const radians=Math.PI/180
const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x)

// Build the gaze cues once. Random seeks, reverse playback, exports and
// chunks of a worker bake all sample the same timeline, without stepping it.
let gaze
function eyeTrack(){
  const step=eyeMotion(17)
  return Array.from({length:face.frames},(_,i)=>{
    const {x,y,blink,squeeze}=step(i?1/face.fps:0)
    const weight=smooth(Math.min(i,face.frames-2-i)/(.45*face.fps))
    return {x:x*weight,y:y*weight,blink:blink*weight,squeeze:squeeze*weight}
  })
}

// Resolve the fitted character's own names at bind time. All rotations are
// local offsets, so no reference skeleton or recorded transforms are needed.
function sampler({rig,independent=false,animateEyes=true}){
  const joints=Object.fromEntries(rig.jointNames.map((key,i)=>[key,i]))
  const names=rig.head?.rawControls??[]
  const ids=Object.fromEntries(names.map((key,i)=>[key,i]))
  const raw=new Float32Array(names.length),n=rig.jointNames.length
  const rotations=new Float32Array(4*n),translations=new Float32Array(3*n)
  const scales=new Float32Array(3*n)
  const out={raw,rotations,translations,scales}
  const eyes=animateEyes&&names.length?eyeChannels(names,raw):null
  if(eyes)gaze??=eyeTrack()
  const euler=new Euler(0,0,0,'ZYX'),rotation=new Quaternion()
  function turn(name,x,y,z){
    const i=joints[name]
    if(i===undefined)return
    rotation.setFromEuler(euler.set(x*radians,y*radians,z*radians,'ZYX')).toArray(rotations,i*4)
  }
  function express(name,value){
    if(ids[name]!==undefined)raw[ids[name]]+=value
  }
  return seconds=>{
    if(!Number.isFinite(seconds))throw Error('Invalid animation time')
    const time=Math.max(0,Math.min(seconds,independent?(face.frames-1)/face.fps:length))
    // Whole cycles make the pose and velocity continuous at the seam.
    const phase=time>=length?0:time*(2*Math.PI/length)
    const wave=(cycles,offset=0)=>Math.sin(cycles*phase+offset)
    const air=11*phase+.36*wave(3)+.19*wave(2)
    const breath=Math.sin(air)+.12*Math.sin(2*air)
    const follow=Math.sin(air-.5)
    const weight=.76*wave(5,.35)+.24*wave(2)
    const twist=3.6*wave(4,-.2)+1.4*wave(7)
    const glance=3.8*wave(6)+2.1*wave(11,.5)
    const nod=-2.6+3.6*wave(3,-.4)+1.7*wave(8)-.9*wave(13,.8)
    const tilt=2.45*wave(4,-.4)+1.15*wave(7,.8)
    rotations.fill(0)
    for(let i=3;i<rotations.length;i+=4)rotations[i]=1
    translations.fill(0)
    scales.fill(1)
    if(joints.pelvis!==undefined){
      const p=joints.pelvis*3
      translations[p]=.021*weight
      translations[p+2]=-.003+.00115*breath-.0013*weight*weight
      translations[p+1]=.002*wave(7)
    }
    turn('pelvis',-.45*twist,-.8*weight,.75)
    turn('spine_01',.1*twist,.23*weight,1-.18*breath)
    turn('spine_02',.2*twist,.26*weight,.15*breath)
    turn('spine_03',.35*twist,.36*weight,-1.25+.52*breath)
    turn('spine_04',.35*twist,.29*weight,-1.4+.65*breath)
    turn('neck_01',.35*glance,.32*tilt,-1.4-.45*follow+.36*nod)
    turn('neck_02',.22*glance,.22*tilt,-.22*follow+.17*nod)
    turn('head',.43*glance-.4*twist,.46*tilt,.47*nod-.26*follow)
    raw.fill(0)
    if(eyes){
      const key=time*face.fps,i=Math.floor(key),fraction=key-i
      const a=gaze[i],b=gaze[Math.min(i+1,gaze.length-1)]
      const cue={}
      for(const k in a)cue[k]=a[k]+fraction*(b[k]-a[k])
      raw.set(eyes(cue))
    }
    for(const side of ['l','r']){
      const left=side==='l',sign=left?1:-1
      const swing=wave(7,sign*.8)-sign*.23*twist
      const suffix='_'+side
      turn('clavicle'+suffix,0,4.4-.83*breath+.65*sign,-5+.58*swing)
      turn('upperarm'+suffix,-7+.7*follow,23+.65*follow-sign*.58*weight,12+1.7*swing-sign*.8)
      turn('lowerarm'+suffix,0,0,21+1.25*wave(7,sign*.8-.45)+sign*1.8)
      turn('hand'+suffix,-9+1.7*swing,-3.5+.73*weight,-4+1.3*wave(7,sign*.8-1))
      const relax=.49+.13*wave(6,sign)+.08*sign
      turn('thumb_01'+suffix,-7,5,3)
      turn('thumb_02'+suffix,0,0,6*relax)
      for(const [finger,bends] of fingerCurls)
        for(let i=0;i<3;i++)turn(finger+'_0'+(i+1)+suffix,0,0,bends[i]*relax)
      const eye=left?'L':'R'
      express('mouthCornerPull'+eye,.034+.02*wave(4,sign*.14))
      express('browRaiseIn'+eye,.018+.014*wave(6,sign*.25))
      express('eyeCheekRaise'+eye,.032+.012*follow)
    }
    express('jawOpen',.012+.006*breath)
    return out
  }
}
const fingerCurls=[['index',[10,15,3]],['middle',[15,20,4]],['ring',[18,25,5]],['pinky',[12,20,4]]]
export async function loadClip(id){
  if(!Object.hasOwn(clips,id))throw Error('Unknown preview track')
  return {...clips[id],sampler}
}

import {Vector2,Vector4} from 'three'
import {inheritSource} from '../studio/material-slots.js'
import {fidelitySettings} from '../portrait/fidelity-settings.js'

// Bind by channel name. A fitted head, a recorded performance and an eye-only
// preview all provide evaluated channels, including the per-side overrides.
const unit=x=>Number.isFinite(x)?Math.min(1,Math.max(0,x)):0
export function bindSkinActions(names){
  const index=new Map(names?.map((name,i)=>[name,i]))
  return raw=>{
    const read=id=>unit(raw?.[index.get(id)])
    function side(s){
      const action=id=>read(index.has(id+s)?id+s:id)
      const raise=Math.max(action('browRaiseIn'),action('browRaiseOuter'))
      const frown=action('browDown')
      const squint=Math.max(action('eyeSquintInner'),action('eyeCheekRaise'),
        .36*action('eyeBlink'),.62*action('eyeLowerLidUp'))
      const smile=Math.max(action('mouthCornerPull'),.58*action('mouthDimple'))
      const sneer=Math.max(action('noseWrinkle'),.62*action('mouthUpperLipRaise'))
      const purse=Math.max(action('mouthLipsPurseU'),action('mouthLipsPurseD'),
        .7*action('mouthFunnelU'),.7*action('mouthFunnelD'))
      const open=action('jawOpen')
      // An ordinary smile already drives a little cheek lift. Only
      // explicit eye compression should trigger the extra combined fold.
      const combined=smile*action('eyeSquintInner')
      const depress=action('mouthCornerDepress')
      return {raise,frown,squint,smile,sneer,purse,open,combined,depress}
    }
    return {left:side('L'),right:side('R')}
  }
}

export function skinMotionUnavailable(look,settings,names){
  if(!settings.faceFidelity)return 'Enable Face fidelity.'
  if(!settings.skinMotion)return 'Expression detail is off.'
  if(look.shade!=='studio'||look.renderStyle==='anime')return 'Choose Realistic shading.'
  if(!inheritSource(look))return 'Choose “Inherit UI parameters and source textures” in Materials.'
  if(look.creatorMaterials?.enabled&&!['LOD0','LOD1','LOD2'].includes(look.creatorMaterials.lod))
    return 'Expression detail needs face LOD 0, 1 or 2.'
  if(!names?.length)return 'No facial rig is available.'
  if(!(settings.skinMotionColor||settings.skinMotionRelief))return 'Both expression strengths are zero.'
  return ''
}

// Everything, including the diagnostic view and the artist layers, belongs
// to a single figure. Never keep results or raw arrays on shared rig data.
export function skinMotion(posed){
  const uniforms={
    skinMotionGain:{value:new Vector4(0,0,0,0)},skinMotionView:{value:0},
    motionDepress:{value:new Vector2()},
    motionUpperL:{value:new Vector4()},motionUpperR:{value:new Vector4()},
    motionLowerL:{value:new Vector4()},motionLowerR:{value:new Vector4()}
  }
  let look={},names,decode,weights,active=false,reason=''
  function write(upper,lower,{raise,frown,squint,smile,sneer,purse,open,combined}){
    upper.value.set(raise,frown,squint,smile)
    lower.value.set(sneer,purse,open,combined)
  }
  function frame(raw,controls=names,next=look){
    if(controls!==names||!decode){
      names=controls
      decode=bindSkinActions(names)
    }
    weights=decode(raw)
    update(next)
  }
  function update(next){
    look=next
    if(!weights)weights=bindSkinActions()()
    const s=fidelitySettings(look)
    reason=skinMotionUnavailable(look,s,names)
    const procedural=!reason&&s.skinMotionProcedural
    posed.update(look,reason?null:weights)
    const moving=Object.values(weights.left).some(Boolean)||Object.values(weights.right).some(Boolean)
    if(!reason&&!moving)reason='At rest. Try a smile, squint or brow raise.'
    if(!reason&&!procedural&&!posed.uniforms.poseCount.value)
      reason='No active posed map matches this expression.'
    active=!reason
    uniforms.motionDepress.value.set(weights.left.depress,weights.right.depress)
    write(uniforms.motionUpperL,uniforms.motionLowerL,weights.left)
    write(uniforms.motionUpperR,uniforms.motionLowerR,weights.right)
    uniforms.skinMotionGain.value.set(active?s.skinMotionColor*.01:0,active?s.skinMotionRelief*.01:0,
      procedural?1:0,active?1:0)
  }
  return {uniforms,frame,update,get enabled(){return look.faceFidelity===true},get active(){return active},get reason(){return reason},get weights(){return weights}}
}

// Skip diagnostic colors for photos, thumbnails and exported comparisons.
// Return a cleanup so a failed render leaves the inspector exactly as it was.
export function suspendSkinInspection(...figures){
  // Check both surfaces before temporarily changing either inspector.
  for(const figure of figures){
    if(figure?.surface?.motion?.enabled&&figure.surface.overrides?.pending)
      throw Error('Skin maps are still loading. Retry the capture once the preview is ready.')
  }
  const restore=[]
  for(const figure of figures){
    const u=figure?.surface?.uniforms
    if(!u)continue
    const view=u.skinMotionView,light=u.skinLight?.value
    if(view?.value){
      const saved=view.value
      view.value=0
      restore.push(()=>{view.value=saved})
    }
    if(light?.z&&figure.surface.motion?.enabled){
      const saved=light.z
      light.z=0
      restore.push(()=>{light.z=saved})
    }
  }
  return ()=>{for(const undo of restore)undo()}
}

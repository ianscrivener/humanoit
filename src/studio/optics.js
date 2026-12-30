// The toolbar uses a horizontal Super 35 filmback and centimetres.
// A Three perspective camera stores vertical FOV and metre-based distances.
const degrees=180/Math.PI
const finite=(n,lo,hi,fallback)=>Number.isFinite(n)?Math.max(lo,Math.min(hi,n)):fallback
export const standardLens={
  defaults:[18.001738,1,0,24.89],
  field:mm=>2*degrees*Math.atan(24.89/(2*mm)),
  focal:fov=>24.89/(2*Math.tan(fov/(2*degrees)))
}
export function creatorCamera(native=standardLens){
  const [fov,near,far]=native.defaults
  return {fov,near,far,ortho:false,speed:1}
}
// Changing navigation or clipping must not convert a saved vertical lens
// into a horizontal lens tied to the current inspector width.
export function patchOptics(state,patch,native){
  const camera={...state,...patch}
  if('fov' in patch)delete camera.focal
  if(camera.far!=null&&('near' in patch||'far' in patch))camera.far=readOptics(camera,1,native).far
  return camera
}

// Fit a saved width/height inside the live viewport without moving the
// camera. The lens at the saved gate controls perspective and zoom.
export function fitGate(vfov,aspect,gate){
  if(!(gate>aspect&&aspect>0))return vfov
  return 2*degrees*Math.atan(Math.tan(vfov/(2*degrees))*gate/aspect)
}

export function readOptics(state,aspect,native){
  native??=standardLens
  const defaults=creatorCamera(native)
  const near=finite(state?.near,.001,100,defaults.near)
  const savedFar=finite(state?.far,.01,100000,0)
  const far=state?.far&&savedFar<100000&&savedFar>near?savedFar:0
  const speed=finite(state?.speed,.1,4,1)
  // Legacy projects encode focal length against a fixed 24 mm vertical gate.
  // Preserve those saved compositions until the artist chooses optics.
  const legacy=!Number.isFinite(state?.fov)
  const vertical=2*degrees*Math.atan(12/finite(state?.focal,1,1000,68))
  const horizontal=legacy?2*degrees*Math.atan(aspect*Math.tan(vertical/(2*degrees))):
    finite(state.fov,1,170,defaults.fov)
  const vfov=legacy?vertical:2*degrees*Math.atan(Math.tan(horizontal/(2*degrees))/aspect)
  return {ortho:!!state?.ortho,near,far,speed,fov:horizontal,vfov,focal:native.focal(horizontal),legacy}
}

// The artist's stored near plane is the minimum. At distant perspective
// framing there is no need to spend depth precision on empty space in front
// of the subject. Use a conservative actual bound, not a screen-size LOD.
// Close/cropped/orthographic views retain their authored projection.
export function precisionNear(near,far,closest,enabled=true){
  if(!enabled||!Number.isFinite(closest)||closest<=2||!(near>0)||!(far>near))return near
  return Math.max(near,Math.min(closest*.2,far*.1))
}

// Private, offline refinement of the fitted pupil response. The eye
// refresh stores one gain per latitude, but those latitudes are unevenly
// spaced. Keep the pole and sclera fixed and regularize the gain slope
// along the current cornea, using the existing calibration as the prior.
import {EYE,LEFT,RIGHT} from '../../src/head/archive.js'
import {readArray} from '../../src/character/arrays.js'

const around=32,step=2**-24,budget=2**-17

function refine(head,start,side,rings,out){
  const {native:p,jointNames,skinOffsets:o,skinIds:ids,skinWeights:w}=head
  const pupil=jointNames.indexOf('FACIAL_'+side+'_Pupil')
  const eye=jointNames.indexOf('FACIAL_'+side+'_EyeParallel')
  if(eye<0||pupil<0||rings.length!==EYE||new Set(rings).size!==EYE||
     !rings.every(i=>Number.isInteger(i)&&i>=0&&i<EYE))throw Error('Invalid pupil layout')
  const pole=start+rings[0]
  const sample=v=>{
    const j=o[v]
    if(o[v+1]-j!==2||ids[j]!==eye||ids[j+1]!==pupil||
       !(w[j]>0&&w[j+1]>0)||Math.abs(w[j]+w[j+1]-1)>1e-6)throw Error('Invalid pupil binding')
    return w[j+1]
  }
  const gain=[sample(pole)],spacing=[0]
  for(let r=1;r<=7;r++){
    const offset=1+(r-1)*around
    let length=0
    for(let k=0;k<around;k++){
      const v=start+rings[offset+k],u=r===1?pole:start+rings[offset+k-around]
      const a=3*v,b=3*u
      const d=Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2])
      if(!Number.isFinite(d)||!d)throw Error('Invalid pupil spacing')
      length+=d
      if(r===7){
        if(o[v+1]-o[v]!==1||ids[o[v]]!==eye||w[o[v]]!==1)throw Error('Invalid outer pupil boundary')
      }else{
        const value=sample(v)
        if(!k)gain.push(value)
        if(value!==gain[r]||value>=gain[r-1])throw Error('Invalid pupil falloff')
      }
    }
    spacing.push(length/around)
  }
  gain.push(0)
  let changed=0,peak=0
  for(let r=1;r<=6;r++){
    const t=spacing[r]/(spacing[r]+spacing[r+1])
    const linear=gain[r-1]*(1-t)+gain[r+1]*t
    // One shared step per ring avoids changing the aperture shape.
    // Equal and opposite Float32 steps conserve the exact incoming sum.
    const adjustment=Math.round((linear-gain[r])*.0001/step)*step
    const delta=Math.max(-budget,Math.min(budget,adjustment))
    if(!delta)continue
    for(let k=0;k<around;k++){
      const j=o[start+rings[1+(r-1)*around+k]]
      const a=w[j]-delta,b=w[j+1]+delta
      if(!(a>0&&b>0)||Math.fround(a)!==a||Math.fround(b)!==b||
         Math.sign(a-b)!==Math.sign(w[j]-w[j+1]))throw Error('Unsafe pupil adjustment')
      out[j]=a
      out[j+1]=b
      changed++
    }
    peak=Math.max(peak,Math.abs(delta))
  }
  return {side,changed,peak}
}

export function installPupilRefit({head,assets}){
  const spec=JSON.parse(assets.get('model.json')),{face}=spec
  if(!face.petiteFrame||face.pupilRefit||head.eyeRings?.length!==2)
    throw Error('Expected a refreshed Petite profile without a pupil refit')
  const bytes=Buffer.from(assets.get('face.student'))
  const out=readArray(bytes,face.parameters.skinWeights)
  if(!(out instanceof Float32Array)||out.buffer!==bytes.buffer||out.length!==head.skinWeights.length||
     out.length!==head.skinOffsets.at(-1)||!out.every((x,i)=>x===head.skinWeights[i]))throw Error('Stale pupil weights')
  const summary=[refine(head,LEFT,'L',head.eyeRings[0],out),refine(head,RIGHT,'R',head.eyeRings[1],out)]
  face.pupilRefit={version:1,source:'fitted-rig'}
  assets.set('face.student',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return summary
}

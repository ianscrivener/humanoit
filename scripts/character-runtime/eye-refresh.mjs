import {EYE,HEAD,LEFT,RIGHT} from '../../src/head/archive.js'
import {replaceSkin,repack} from './procedural-mouth.mjs'
import {refitGlobe} from './eye-surface.mjs'

// Soft pupil falloff over the central six bands. Use the same two
// parented eye controls as the animator, with a rigid outer sclera.
export function pupilInfluence(row){
  if(row===0)return .9
  if(row>=7)return 0
  const t=(row-1)/6
  return .75*(1-t)**2*(1-.58*t**4)
}

// Calibrate one gain per latitude against the existing animator's pupil
// travel. A small smoothness prior damps the step between adjacent bands.
// A generic falloff alone visibly changes the extreme dilation controls.
export function fitPupilResponse(head,start,pupil,rings){
  const sums=new Float64Array(26),counts=new Uint16Array(26)
  for(const [i,id] of rings.entries()){
    const row=Math.ceil(i/32),slot=start+id
    counts[row]++
    for(let j=head.skinOffsets[slot];j<head.skinOffsets[slot+1];j++)
      if(head.skinIds[j]===pupil)sums[row]+=head.skinWeights[j]
  }
  const measured=sums.map((sum,row)=>sum/counts[row])
  if(!(measured[0]>.5)||!measured.every((w,i)=>w>=0&&w<=1&&(!i||w<=measured[i-1]))||
     measured.slice(7).some(Boolean))throw Error('Unexpected pupil calibration')
  return measured.map((w,i)=>w+.005*(pupilInfluence(i)-w))
}

export function installEyes({head,assets}){
  const spec=JSON.parse(assets.get('model.json'))
  const {face,portrait:{layout}}=spec
  if(!layout.dentalPins||layout.eyeRings)throw Error('Expected the private dental preview before eye conversion.')
  const attachments=head.attachments.slice(),fitAttachments=head.fitAttachments.slice()
  const rows=new Map(),summary=[],edits={}
  layout.eyeRings=[]
  for(const [slot,start,side] of [['eyeLeft',LEFT,'L'],['eyeRight',RIGHT,'R']]){
    const offset=3*(start-HEAD),end=offset+3*EYE
    const shape=refitGlobe(attachments.subarray(offset,end),head[slot+'Faces'])
    const {positions,delta,rings,triangles,peak}=shape
    attachments.set(positions,offset)
    for(let i=0;i<delta.length;i++)fitAttachments[offset+i]+=delta[i]
    layout[slot]=Array.from(triangles)
    layout.eyeRings.push(rings)
    edits[slot]=delta
    const joint=name=>head.jointNames.indexOf('FACIAL_'+side+'_'+name)
    const globe=joint('EyeParallel'),pupil=joint('Pupil')
    const gains=fitPupilResponse(head,start,pupil,rings)
    for(const [i,id] of rings.entries()){
      const w=gains[Math.ceil(i/32)]
      rows.set(start+id,w?[[globe,1-w],[pupil,w]]:[[globe,1]])
    }
    summary.push({slot,vertices:rings.length,triangles:triangles.length/3,peakMm:peak})
  }
  const source=assets.get('face.student'),skin=replaceSkin(head,rows)
  assets.set('face.student',repack(face,source,source.subarray(0,face.layerBytes),{attachments,fitAttachments,...skin}))
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {summary,migration:{'eye-edits':edits}}
}

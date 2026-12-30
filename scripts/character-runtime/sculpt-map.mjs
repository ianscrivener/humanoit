import {quadMirror} from '../../src/character/quad-mirror.js'
import {surfaceMirror} from '../../src/character/surface-mirror.js'

// Generate solely from the fitted surface. The incoming field is consulted
// only after generation to reject a change to saved mirrored sculpt edits.
export function installSculptMap({body,assets}){
  const spec=JSON.parse(assets.get('model.json'))
  const {portrait,body:{headCount}}=spec
  if(!spec.face.petiteFrame||portrait.quadMirror!==undefined||portrait.surfaceMirror!==undefined)
    throw Error('Expected a Petite profile without a generated mirror')
  const mirror=quadMirror(body,headCount)
  if(!Array.isArray(portrait.mirror)||portrait.mirror.length!==headCount||
     mirror.some((v,i)=>v!==portrait.mirror[i]))throw Error('Incompatible mirrored sculpt edits')
  delete portrait.mirror
  portrait.quadMirror=1
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  const center=mirror.filter((v,i)=>v===i).length
  return {vertices:headCount,center,pairs:(headCount-center)/2}
}

// A vertex remains a saved address. Check each one against the incoming
// profile offline, independently of the continuous brush projection.
export function installSurfaceMirror({body,head,assets}){
  const spec=JSON.parse(assets.get('model.json'))
  const {portrait,body:{headCount}}=spec
  if(!spec.face.petiteFrame||portrait.quadMirror!==1||'surfaceMirror' in portrait||
     'mirror' in portrait||head.mirror?.length!==headCount)throw Error('Expected a Petite quad mirror')
  const {vertex}=surfaceMirror(body,headCount)
  let center=0
  for(let i=0;i<headCount;i++){
    const mate=vertex(i)
    if(mate!==head.mirror[i])throw Error('Incompatible mirrored sculpt edits')
    if(mate===i)center++
  }
  delete portrait.quadMirror
  portrait.surfaceMirror=1
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {vertices:headCount,center,pairs:(headCount-center)/2}
}

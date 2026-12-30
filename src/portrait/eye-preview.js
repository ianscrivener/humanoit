import {surfaceNormals} from '../character/surface-flow.js'
import {facePlayer} from '../motion/face-player.js'
import {HEAD} from '../head/archive.js'
import {eyeChannels} from './eye-motion.js'

// The editor may be displaying a posed body, a blend of several scanned
// heads or a free-standing face. Apply only the change from its edited eye
// pose, in its own head frame. Never use project or solver arrays as scratch.
export function eyePreview(body,geometry,portrait,model,settings){
  const {position,normal,pigment}=geometry.attributes
  const original=position.array,normals=normal.array
  const shading=normals.slice()
  const computeNormals=surfaceNormals(body,body.triangles??geometry.index.array)
  const channels=eyeChannels(body.head.rawControls,model.head.raw)
  const pose=facePlayer(body,model,settings)
  function draw(frame,pupil){
    portrait.moveEyes(frame,position.array,pupil)
    pigment.array.set(portrait.tint.subarray(0,3*HEAD))
    pigment.needsUpdate=true
    position.needsUpdate=true
    normal.needsUpdate=true
  }
  function update(sample){
    const {head,positions}=pose(channels(sample))
    position.array=positions;normal.array=shading
    computeNormals(positions,shading)
    // An eye-only preview must retain the fitted fabric normals below the head.
    shading.set(normals.subarray(3*HEAD),3*HEAD)
    draw(head,sample.pupil)
    return head.raw
  }
  function restore(){
    position.array=original;normal.array=normals
    draw(model.head,0)
  }
  return {update,restore}
}

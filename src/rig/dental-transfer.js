import {Matrix3,Matrix4,Vector3} from 'three'
import {jawMatrix,posedJaws} from '../head/dental-frame.js'
import {tongueFit,liningIndices} from '../head/tongue-fit.js'
import {restDentition} from '../head/dental-envelope.js'

// The animation solver targets the native jaw pins, which do not include
// the extra clearance between procedural crowns during a jaw excursion.
// Reconstruct the six moving pins, then replace the tongue samples in
// the solver with their fitted surface. Only the procedural crowns need
// a separate translation because their vertices are absent from the fit.
export function biteTransfer(head){
  const {jaws}=head.layout,shape=restDentition(head)
  const pins=new Set(jaws.flatMap(j=>j.ids))
  const ids=liningIndices(head.layout)
  const soft=ids.filter(id=>!pins.has(id)&&(head.layout.proceduralMouth||head.layout.toothUV[id*2+1]>.30))
  const local=new Float64Array(head.teeth.length)
  const inverse=new Matrix4(),rotation=new Matrix3(),point=new Vector3(),move=new Vector3()
  return (points,frame)=>{
    inverse.copy(frame).invert()
    for(const id of pins){
      point.fromArray(points,id*3).applyMatrix4(inverse).toArray(local,id*3)
    }
    for(const id of ids)point.fromArray(points,id*3).applyMatrix4(inverse).toArray(local,id*3)
    const placed=posedJaws(head,local,shape)
    const surface=tongueFit(head,local,placed,shape)
    for(const id of soft)surface(point,id).applyMatrix4(frame).toArray(points,id*3)
    const driver=jawMatrix(jaws[1],local)
    return move.setFromMatrixPosition(placed[1]).sub(point.setFromMatrixPosition(driver))
      .applyMatrix3(rotation.setFromMatrix4(frame))
  }
}

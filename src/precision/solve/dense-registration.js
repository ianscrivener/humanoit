import {Matrix4,Vector3} from 'three'
import {anchors,featureMarks,point} from './surface.js'

const vector=(v,n=3)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite)
const known=new Set([...anchors,...featureMarks].map(([i])=>i))

// Never trust a supplied RMS or projected landmarks. The existing seven
// picks give a second check on the scan, transform and current wearer.
export function verifyDenseFrame(frame,identity,fresh,positions){
  const {matrix,offset}=readDenseRegistration(frame,identity)
  const transform=new Matrix4().fromArray(matrix).multiply(new Matrix4().fromArray(fresh.matrix).invert())
  let squared=0
  const landmarks=fresh.landmarks.map(({i,target},j)=>{
    const p=new Vector3().fromArray(target).applyMatrix4(transform)
    if(j<anchors.length)squared+=p.distanceToSquared(point(positions,i))
    return {i,target:p.toArray()}
  })
  const rms=Math.sqrt(squared/anchors.length)
  if(!(rms<9)||landmarks.length<anchors.length)throw Error('Frozen frame misses the current landmarks.')
  return {matrix,offset,landmarks,rms}
}

// Allow both a saved fit report and the registration object itself. A frozen
// transform is a proper similarity, in the same quarter-turn and wearer frame
// as the mark solve. Never accept a shear or a reflection as a new identity.
export function readDenseRegistration(input,{sha256,turn,offset}={}){
  const source=input?.registration??input
  for(const saved of new Set([input,source])){
    if(saved?.sha256!==undefined&&saved.sha256!==sha256)throw Error('Registration belongs to a different scan.')
    if(saved?.turn!==undefined&&saved.turn!==turn)throw Error('Registration and scan orientation differ.')
  }
  const {matrix,rms,landmarks}=source??{}
  if(!vector(matrix,16)||matrix[3]||matrix[7]||matrix[11]||matrix[15]!==1)
    throw Error('Expected a finite, affine registration matrix in column-major order.')
  const m=new Matrix4().fromArray(matrix)
  const axes=[0,1,2].map(i=>new Vector3().setFromMatrixColumn(m,i))
  const scale=axes[0].length(),det=m.determinant()
  if(!Number.isFinite(det)||!(det>0)||axes.some((axis,i)=>
    Math.abs(axis.length()/scale-1)>1e-5||Math.abs(axis.dot(axes[(i+1)%3]))>1e-5*scale*scale))
    throw Error('Registration must preserve orientation and use a uniform positive scale.')
  const out={matrix:matrix.slice()}
  if(rms!==undefined){
    if(!Number.isFinite(rms)||rms<0)throw Error('Invalid registration RMS.')
    out.rms=rms
  }
  if(landmarks!==undefined){
    const seen=new Set()
    if(!Array.isArray(landmarks)||landmarks.length>known.size)throw Error('Invalid registration landmarks.')
    out.landmarks=landmarks.map(row=>{
      if(!known.has(row?.i)||seen.has(row.i)||!vector(row.target))throw Error('Invalid registration landmark.')
      seen.add(row.i)
      return {i:row.i,target:row.target.slice()}
    })
  }
  const shift=source?.offset===undefined?offset:source.offset
  if(shift!==undefined){
    if(!vector(shift)||offset&&(!vector(offset)||offset.some((v,i)=>Math.abs(v-shift[i])>1e-5)))
      throw Error('Registration and wearer head frames differ. Register this body again.')
    out.offset=shift.slice()
  }
  return out
}

import {Matrix3} from 'three'
import {HEAD} from '../../head/archive.js'
import {performanceSettings} from '../../head/performance.js'
import {validAge} from '../../character/age.js'
import {headOffset,inHeadFrame} from './surface.js'

const count=3*HEAD
const neutral=head=>({...head,expression:{},rawExpression:{}})
const isBuffer=v=>v instanceof Float32Array||v instanceof Float64Array
function checkSurface(points){
  if(!isBuffer(points)||points.length<count||points.length%3||!points.every(Number.isFinite))
    throw Error('Missing or invalid wearer surface. Reopen the character and refresh the head preview.')
}
function projectionOf(values){
  if(!values)return null
  if(values.length!==16||!values.every(Number.isFinite))throw Error('Invalid wearer projection. Reopen the character.')
  const matrix=new Matrix3().setFromMatrix4({elements:values})
  const det=matrix.determinant()
  if(!Number.isFinite(det)||det<=1e-10)throw Error('Cannot project this head onto the wearer. Check body scale and orientation.')
  return matrix
}

// Capture a matching pair before a worker can yield to another editor frame.
// The displayed face may have an expression. Its local anchor is subtracted
// from that same display, so the expression never becomes part of the fit.
export function denseWearer({s,model}){
  if(s?.engine!=='epic'||!s.head||!model?.head)throw Error('Choose an editable Creator face for dense fitting.')
  if(model.head.inspectTeeth)throw Error('Close dental inspection before fitting a face.')
  const {head,restPositions,rest}=model
  checkSurface(head.anchor)
  checkSurface(restPositions)
  const projection=rest?.headProjection
  if(head.coupled&&!projection)throw Error('Missing welded head projection. Reopen the character and refresh the head preview.')
  projectionOf(projection)
  return {anchor:head.anchor.slice(0,count),points:restPositions.slice(0,count),
    projection:projection&&Array.from(projection),coupled:!!head.coupled,
    age:s.detail?.age,fidelity:s.look?.faceFidelity===true}
}

// The registration and runtime can differ by a few Float32 ulps. A larger
// mismatch indicates another identity, age, package, or an outdated preview.
function agrees(a,b){
  for(let i=0;i<count;i+=3){
    const x=a[i]-b[i],y=a[i+1]-b[i+1],z=a[i+2]-b[i+2]
    if(!(x*x+y*y+z*z<=1e-10))return false // 0.01 mm
  }
  return true
}

// Dense fitting only edits the final residual. On a coupled Creator body,
// the underlying neutral sculpt is already seated by the weld. Replacing
// that body with a template and applying the whole identity again shifts
// every point. Carry only the change in local anchor through the same
// linear transform used by head/weld.js and head/index.js.
export function densePose({data,rig,head,restPositions=data.anchor,wearer,
  fidelity=wearer?.fidelity??false,age=wearer?.age,offset}){
  if(!head||!rig?.apply)throw Error('Load the character head rig before fitting.')
  if(age!==undefined&&!validAge(age))throw Error('Check the character age before fitting.')
  checkSurface(restPositions)
  const positions=restPositions.slice()
  const shift=offset??headOffset(positions,data.anchor)
  if(shift.length!==3||!shift.every(Number.isFinite))throw Error('Invalid wearer offset. Register the head again.')
  const frame=Array.from(shift)
  const apply=settings=>rig.apply({positions},performanceSettings({
    engine:'epic',head:settings,detail:{age},look:{faceFidelity:fidelity}
  }))
  let reference=apply(neutral(head))
  checkSurface(reference.head?.anchor)
  const matrix=projectionOf(wearer?.projection)
  if(wearer){
    checkSurface(wearer.anchor)
    checkSurface(wearer.points)
    if(wearer.coupled&&!matrix)throw Error('Missing welded head projection. Refresh the head preview.')
    if(!agrees(reference.head.anchor,wearer.anchor))reference=apply(head)
    if(!agrees(reference.head.anchor,wearer.anchor)||!matrix&&!agrees(reference.positions,wearer.points))
      throw Error('The face rig does not match this wearer. Reload the character packages and refresh the head preview.')
  }
  // Use the rig's own projection directly when the two frames agree
  // exactly. This avoids rounding a subtracted expression a second time.
  const standard=projectionOf(reference.headProjection)
  const direct=!matrix||!wearer.coupled&&standard?.equals(matrix)&&
    wearer.points.every((value,i)=>value===reference.positions[i])
  const projection=matrix??standard
  const posed=settings=>{
    const result=apply(settings)
    if(direct){
      const world=inHeadFrame(result.positions,frame)
      return world===result.positions?world.slice():world
    }
    const p=result.head.anchor,m=matrix.elements,live=wearer.anchor,out=positions.slice()
    for(let i=0;i<count;i+=3){
      const x=p[i]-live[i],y=p[i+1]-live[i+1],z=p[i+2]-live[i+2]
      out[i]=wearer.points[i]+m[0]*x+m[3]*y+m[6]*z
      out[i+1]=wearer.points[i+1]+m[1]*x+m[4]*y+m[7]*z
      out[i+2]=wearer.points[i+2]+m[2]*x+m[5]*y+m[8]*z
    }
    return inHeadFrame(out,frame)
  }
  return Object.assign(settings=>posed(neutral(settings)),{
    posed,evaluate:settings=>apply(settings).head,projection:projection?.clone()
  })
}

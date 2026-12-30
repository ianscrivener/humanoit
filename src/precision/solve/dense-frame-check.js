// A dense residual is meaningful only after whole-face registration.
// Diagnose a competing similarity in scratch space. Never write that
// transform to the head or scan, or pass its matches to the fitter.
import {Quaternion,Vector3} from 'three'
import {measureSurface} from './surface.js'
import {vertexNormals} from './wrap-target.js'

const stable=new Set(['Forehead','Glabella','Brows','Cheeks','Nose','Nose base','Philtrum','Jaw','Chin','Under chin'])

// Sample the whole neutral face, independently of the selected brush,
// the caller's landmark RMS and the fitter's limited ray travel. Reserve
// a quarter of spatial cells for checking the competing transform.
function sample(base,{outer,hidden,regions},nearest){
  const normal=vertexNormals(base,outer),cells=new Set(),points=[]
  for(let f=0;f<regions.length;f++){
    if(hidden[f]||!stable.has(regions[f]))continue
    for(let k=0;k<3;k++){
      const j=3*outer[3*f+k],p=new Vector3().fromArray(base,j)
      const x=Math.floor(p.x/5),y=Math.floor(p.y/5),z=Math.floor(p.z/5)
      const cell=x+','+y+','+z
      if(cells.has(cell))continue
      cells.add(cell)
      const n=new Vector3().fromArray(normal,j),hit=nearest(p)
      if(hit.distance>16||hit.normal.dot(n)<.45)continue
      const hold=((x+3*y+2*z)&3)===0
      // Left/right and upper/lower face in the template eye frame.
      points.push({p,n,hold,before:hit.distance,sector:(p.x>0?1:0)+(p.y> -24?2:0)})
    }
  }
  return {points,total:cells.size}
}

// Seven damped normal equations. Columns are translation, rotation and
// log scale. Normalize the lever arms so damping is in millimetres.
const radius=70
function solve(a,b){
  for(let i=0;i<7;i++){
    for(let j=0;j<=i;j++){
      let v=a[7*i+j]
      for(let k=0;k<j;k++)v-=a[7*i+k]*a[7*j+k]
      if(i===j)a[7*i+i]=Math.sqrt(v)
      else{
        a[7*i+j]=v/a[7*j+j]
        b[i]-=a[7*i+j]*b[j]
      }
    }
    b[i]/=a[7*i+i]
  }
  for(let i=6;i>=0;i--){
    for(let j=i+1;j<7;j++)b[i]-=a[7*j+i]*b[j]
    b[i]/=a[7*i+i]
  }
  return b.every(Number.isFinite)
}

// Point-to-plane registration of the training cells only. Tighten the
// robust loss as the estimate settles, so localized anatomy and hair
// have less leverage than agreement across the rest of the face.
function estimate(points,nearest,frame,project){
  const p=new Vector3(),arm=new Vector3(),cross=new Vector3(),axis=new Vector3()
  const a=new Float64Array(49),b=new Float64Array(7)
  for(let pass=0;pass<10;pass++){
    a.fill(0);b.fill(0)
    let used=0
    for(const row of points){
      if(row.hold)continue
      project(row.p,p)
      const hit=nearest(p),n=hit.normal
      if(hit.distance>16||n.dot(axis.copy(row.n).applyQuaternion(frame.turn))<.45)continue
      arm.copy(p).sub(frame.pivot).multiplyScalar(1/radius)
      cross.crossVectors(arm,n)
      const jac=[n.x,n.y,n.z,cross.x,cross.y,cross.z,arm.dot(n)]
      const residual=hit.target.sub(p).dot(n)
      const w=1/(1+(hit.distance/Math.max(.8,3.5/(pass+1)))**2)
      for(let i=0;i<7;i++){
        const u=w*jac[i]
        b[i]+=u*residual
        for(let j=0;j<=i;j++)a[7*i+j]+=u*jac[j]
      }
      used++
    }
    for(let i=0;i<7;i++)a[8*i]+=.0001*used
    if(used<80||!solve(a,b))return false
    const angle=axis.fromArray(b,3).length()/radius
    const delta=new Quaternion().setFromAxisAngle(axis.normalize(),angle)
    const scale=Math.exp(b[6]/radius)
    if(angle>.35||Math.abs(scale-1)>.25||Math.hypot(b[0],b[1],b[2])>20)return false
    frame.shift.applyQuaternion(delta).multiplyScalar(scale).add(axis.fromArray(b))
    frame.turn.premultiply(delta).normalize()
    frame.scale*=scale
    if(Math.hypot(...b)<.005)break
  }
  return true
}

export function checkDenseFrame(base,parts,bvh){
  const nearest=measureSurface(bvh),{points,total}=sample(base,parts,nearest)
  const held=points.filter(row=>row.hold),samples=points.length,heldOut=held.length
  const report={status:'insufficient',samples,heldOut,beforeMm:0,afterMm:0,
    displacementMm:0,rotationDeg:0,scale:1,improvedFraction:0}
  const sectors=[0,0,0,0]
  for(const row of held)sectors[row.sector]++
  if(samples<120||samples<.35*total||heldOut<32||sectors.some(n=>n<5))return report
  const pivot=new Vector3(),frame={turn:new Quaternion(),scale:1,shift:new Vector3(),pivot}
  for(const row of points)if(!row.hold)pivot.add(row.p)
  pivot.divideScalar(samples-heldOut)
  const project=(v,out)=>out.copy(v).sub(pivot).applyQuaternion(frame.turn)
    .multiplyScalar(frame.scale).add(frame.shift).add(pivot)
  if(!estimate(points,nearest,frame,project))return report
  const moved=new Vector3()
  let before=0,after=0,distance=0,spread=0,improved=0
  const gains=[0,0,0,0]
  for(const {p,sector,before:d} of held){
    const error=nearest(project(p,moved)).distance
    before+=Math.min(8,d);after+=Math.min(8,error)
    distance+=p.distanceToSquared(moved)
    spread+=p.distanceToSquared(pivot)
    if(d-error>.15){improved++;gains[sector]++}
  }
  const displacementMm=Math.sqrt(distance/heldOut)
  const rotationDeg=frame.turn.angleTo(new Quaternion())*180/Math.PI
  const improvedFraction=improved/heldOut,scale=frame.scale
  const beforeMm=before/heldOut,afterMm=after/heldOut
  // Submillimetre residuals can improve substantially in percentage terms.
  // Require an absolute gain as well, and count broad support separately
  // so one mismatched feature cannot certify a global registration error.
  // Cap both means at the maximum supported 8 mm of local travel above.
  const widespread=gains.filter((n,i)=>n>=.45*sectors[i]).length>=3
  const large=displacementMm>3||rotationDeg>3||Math.abs(scale-1)>.035
  const better=beforeMm-afterMm>Math.max(.18,.22*beforeMm)
  // A smaller rigid error can explain almost the entire residual on a
  // previously fitted face. Avoid treating a diffuse change of fullness
  // as drift. Removing scale changes the held-out positions by scaleMm
  // RMS, so rigid travel is at least displacementMm - scaleMm and the
  // rigid-only mean error is at most afterMm + scaleMm.
  const scaleMm=Math.abs(scale-1)*Math.sqrt(spread/heldOut)
  const rigid=displacementMm-scaleMm>1.25&&afterMm+scaleMm<.2*beforeMm&&
    improvedFraction>.8&&gains.every((n,i)=>n>=.6*sectors[i])
  if(better&&(rigid||large&&widespread&&improvedFraction>.55))report.status='mismatch'
  else if(beforeMm<3&&!(large&&better))report.status='pass'
  return {...report,beforeMm,afterMm,displacementMm,rotationDeg,scale,improvedFraction}
}

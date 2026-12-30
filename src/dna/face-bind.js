import {Euler,Quaternion,Vector3} from 'three'
import {requireDNA} from './format.js'

// The optional DNA template defines its own parent links and bind axes.
// A fitted local graph has the same ordered joint identities but different
// local transforms. Project its neutral pivots into the template on demand.
export function faceTranslations(t,fit){
  const n=t.parents.length
  requireDNA(n>0&&fit.parents.length===n&&fit.bindLocal.length===9*n&&t.rotation.length===3*n,
    'Invalid face binding dimensions.')
  const out=new Float32Array(3*n)
  if(fit.rigGraph===undefined){
    for(let i=0;i<n;i++){
      requireDNA(!i||t.parents[i]===fit.parents[i],'The face hierarchy is incompatible.')
      for(let j=0;j<3;j++){
        out[3*i+j]=fit.bindLocal[9*i+j]
        requireDNA(Math.abs(fit.bindLocal[9*i+3+j]-t.rotation[3*i+j])<.0001,'Unexpected neutral face rotation.')
      }
    }
    return out
  }
  requireDNA(fit.rigGraph===1&&fit.joints?.length===3*n&&t.parents[0]===0&&fit.parents[0]===0,
    'Unknown face binding.')
  const rad=Math.PI/180,e=new Euler(0,0,0,'ZYX')
  const turn=(a,i)=>new Quaternion().setFromEuler(e.set(a[i]*rad,a[i+1]*rad,a[i+2]*rad))
  const axes=[],fitted=[],points=[],v=new Vector3()
  for(let i=0;i<n;i++){
    const p=t.parents[i],f=fit.parents[i],j=i*3,k=i*9
    requireDNA(!i||Number.isInteger(p)&&p>=0&&p<i&&Number.isInteger(f)&&f>=0&&f<i,'Invalid face parent.')
    const basis=turn(t.rotation,j),pose=turn(fit.bindLocal,k+3)
    const pivot=new Vector3().fromArray(fit.bindLocal,k)
    v.fromArray(fit.joints,j)
    if(i){
      basis.premultiply(axes[p]).normalize()
      pose.premultiply(fitted[f]).normalize()
      pivot.applyQuaternion(fitted[f]).add(points[f])
    }
    requireDNA(pose.angleTo(basis)<.0001*rad,'Unexpected neutral face rotation.')
    requireDNA(v.distanceTo(pivot)<.002,'Inconsistent neutral face pivot.')
    if(i)v.sub(new Vector3().fromArray(fit.joints,3*p)).applyQuaternion(axes[p].clone().invert())
    v.toArray(out,j)
    axes.push(basis);fitted.push(pose);points.push(pivot)
  }
  return out
}

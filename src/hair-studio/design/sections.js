import {CatmullRomCurve3,Vector3} from 'three'
import {smooth} from '../../portrait/surface.js'
import {N} from '../curves.js'

// An implicit first section keeps the follicles and allocation unchanged.
// A roll is absolute about the transported tangent, never cumulative.
export function validSections(rows){
  const bounded=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b
  return Array.isArray(rows)&&rows.length>0&&rows.length<N&&rows.every((r,i)=>
    Array.isArray(r)&&r.length===4&&Number.isFinite(r[0])&&r[0]>(i?rows[i-1][0]:0)&&r[0]<=1&&
    bounded(r[1],1,100)&&bounded(r[2],1,60)&&bounded(r[3],-180,180))
}
function sectionAt({width,depth,sections},u){
  let start=0,roll=0
  for(const [end,w,d,r] of sections??[]){
    if(u<=end){
      const t=(u-start)/(end-start)
      return {width:width+t*(w-width),depth:depth+t*(d-depth),roll:roll+t*(r-roll)}
    }
    start=end;width=w;depth=d;roll=r
  }
  return {width,depth,roll}
}

// More samples near the root. Carry the previous transverse axis along
// the curve to avoid flipping the bundle at inflection points.
export function lockFrames(lock){
  const curve=new CatmullRomCurve3(lock.path),length=curve.getLength()
  if(!(length>=10&&length<=3000))throw Error('Lock recipe: path length must be 10–3000 mm.')
  let axis
  return Array.from({length:N},(_,j)=>{
    const t=j/(N-1),u=t*(.6+.4*t)
    const center=curve.getPointAt(u),tangent=curve.getTangentAt(u)
    if(!(tangent.lengthSq()>.99))throw Error('Lock recipe: degenerate path tangent.')
    if(!axis)axis=new Vector3().crossVectors(tangent,center)
    axis=axis.clone().addScaledVector(tangent,-axis.dot(tangent))
    if(axis.lengthSq()<1e-8){
      axis.set(1,0,0)
      if(Math.abs(tangent.x)>.9)axis.set(0,0,1)
      axis.addScaledVector(tangent,-axis.dot(tangent))
    }
    axis.normalize()
    const {width,depth,roll}=sectionAt(lock,u)
    const across=roll?axis.clone().applyAxisAngle(tangent,roll*Math.PI/180):axis
    const normal=new Vector3().crossVectors(tangent,across)
    const taper=1-(.78-.47*(lock.variation??0))*smooth(.60,1,u)
    return {center,tangent,axis:across,normal,u,length,width,depth,taper}
  })
}

// Project an approximate bundle at each station. This excludes flyaways,
// scatter, binding and contact. A reversal may cross a measured row twice.
export function envelope(lock){
  const path=lock.path??lock.points.map(p=>new Vector3(...p))
  return lockFrames({...lock,path}).map(({center,width,depth,taper,axis,normal})=>{
    const radius=k=>taper*Math.hypot(.5*width*axis[k],.4*depth*normal[k])
    return [center.x,center.y,center.z,radius('x'),radius('z')]
  })
}

import {Quaternion,Vector3} from 'three'
import {profile} from './lower-leg-contours.js'

// Heel sections run from back to front. Each row gives depth, centre
// (lateral, vertical) and half axes in the fitted local frame. The rear
// pole of the tuberosity is also the end of the Achilles path.
const calcaneus=[
  [-.815,0,-.659,0,0],[-.747,.01,-.629,.354,.119],[-.596,.018,-.593,.557,.191],
  [-.401,.004,-.599,.585,.201],[-.199,-.042,-.586,.562,.186],[-.04,-.047,-.571,.556,.158],
  [.135,.04,-.553,.481,.151],[.24,.094,-.561,.392,.137],[.403,.14,-.548,.42,.119],
  [.497,.137,-.544,.31,.089],[.531,.115,-.538,0,0]]
const talus=[
  [-.353,.05,-.274,0,0],[-.269,.057,-.263,.366,.091],[-.166,.037,-.229,.503,.142],
  [-.042,0,-.212,.524,.174],[.101,-.015,-.22,.519,.164],[.19,-.033,-.237,.445,.128],
  [.265,-.069,-.274,.357,.087],[.355,-.15,-.293,.409,.102],[.425,-.164,-.308,.289,.077],
  [.454,-.169,-.314,0,0]]

// Both the surface response and the inspector use the same point on
// the neutral heel, transported by the native foot rotation.
export function bindHeel(basis,map,section,ids,rest){
  const v=new Vector3(),inv=new Quaternion()
  if(rest.rotations)inv.fromArray(rest.rotations,4*ids.foot).invert()
  let depth=0,height=0
  for(const i of map){
    v.fromArray(rest.positions,3*i).sub(basis.ankle)
    if(v.dot(basis.front)>.015||v.dot(basis.up)>0)continue
    height=Math.max(height,-v.dot(basis.up))
    depth=Math.max(depth,-v.dot(basis.front))
  }
  if(height<.02||depth<.012)return
  const [x,,width]=section(0,true)
  function local(xOffset,y,z){
    return new Vector3().addScaledVector(basis.out,x+xOffset*width)
      .addScaledVector(basis.up,y*height).addScaledVector(basis.front,z*depth)
  }
  const [z,u,y]=calcaneus[0]
  const bindPoint=local(u,y,z)
  function locate(frame,space,target,rot){
    if(frame.rotations&&rest.rotations)rot.fromArray(frame.rotations,4*ids.foot).multiply(inv)
    else rot.setFromUnitVectors(basis.up,space.up)
    return target.copy(bindPoint).applyQuaternion(rot).add(space.ankle)
  }
  return {depth,local,locate}
}

// Two rigid landmarks, not a replacement for the detailed foot study.
export function heelAttachment({basis,heel}){
  if(!heel)return
  const {local,depth,locate}=heel
  const v=new Vector3(),rot=new Quaternion()
  function bone(label,rows){
    const count=24,rings=28,n=count*rings
    const bind=new Float32Array((n+2)*3),indices=[]
    const first=rows[0],last=rows.at(-1)
    local(first[1],first[2],first[0]).toArray(bind,n*3)
    local(last[1],last[2],last[0]).toArray(bind,(n+1)*3)
    for(let j=0;j<rings;j++){
      const z=first[0]+(last[0]-first[0])*(j+1)/(rings+1)
      const [x,y,w,h]=profile(rows,z)
      for(let i=0;i<count;i++){
        const angle=2*Math.PI*i/count,a=j*count+i,b=j*count+(i+1)%count
        local(x+w*Math.cos(angle),y+h*Math.sin(angle),z).toArray(bind,3*a)
        if(!j)indices.push(n,b,a)
        if(j===rings-1)indices.push(n+1,a,b)
        else indices.push(a,b,a+count,b,b+count,a+count)
      }
    }
    if(v.crossVectors(basis.out,basis.up).dot(basis.front)<0)indices.reverse()
    const part={kind:'bone',label,positions:bind.slice(),indices:Uint32Array.from(indices)}
    return {part,bind}
  }
  const bones=[
    bone('Talus · ankle landmark',talus),
    bone('Calcaneus · heel landmark',calcaneus)
  ]
  const insertion=new Vector3(),rear=new Vector3(),across=new Vector3(),proximal=new Vector3()
  function update(frame,space){
    locate(frame,space,insertion,rot)
    for(const {bind,part} of bones){
      for(let i=0;i<bind.length;i+=3){
        v.fromArray(bind,i).applyQuaternion(rot).add(space.ankle).toArray(part.positions,i)
        part.ground=Math.min(part.ground,v.y*1000)
      }
    }
    rear.copy(basis.front).negate().applyQuaternion(rot)
    across.copy(basis.out).applyQuaternion(rot)
    proximal.copy(basis.up).applyQuaternion(rot)
  }
  // Fan the insertion over the posterior surface, not through the heel.
  // The distal cap centre is the contact point on the calcaneus.
  function attach(target,ankleRing,offset,t,x,z){
    return target.fromArray(ankleRing,offset).lerp(insertion,t)
      // Keep the last ring proximal to its cap. If both lie in the
      // insertion plane, the fan folds through the anterior wall.
      .addScaledVector(proximal,t*.0025).addScaledVector(across,t*x).addScaledVector(rear,t*(.0016-z*.3+depth*.085*(1-t)))
  }
  return {parts:bones.map(b=>b.part),update,attach,insertion}
}

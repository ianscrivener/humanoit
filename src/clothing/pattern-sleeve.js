import {Quaternion,Vector3} from 'three'
import {sampleEdge} from './pattern.js'

export const armPanel=p=>p.placement==='leftArm'||p.placement==='rightArm'
const jointNames=['upperarm_l','upperarm_r','spine_03','lowerarm_l','hand_l','lowerarm_r','hand_r']

// Posed joints can change in place. Unrelated edits (like finger curls) do
// not require triangulating a new pattern.
export function sleeveJoints(body,frame){
  if(!frame?.joints||!body?.jointNames)return
  return jointNames.map(name=>{
    const i=body.jointNames.indexOf(name)
    return i<0?null:new Vector3().fromArray(frame.joints,i*3)
  })
}

// Read the actual sewn side edges of a tapered sleeve. Keep the widest
// circumference above the join so the unsewn cap can open at the armhole.
function sideSeam(pattern,panel,center){
  const rows=[]
  for(const {a,b,strength} of pattern.seams){
    if(a.panel!==panel.id||b.panel!==panel.id||strength===0)continue
    const point=(span,t)=>sampleEdge(panel,span.edge,(span.start??0)*(1-t)+(span.end??1)*t)
    for(let i=0;i<=16;i++){
      const p=point(a,i/16),q=point(b,i/16)
      if(Math.abs(p.y-q.y)>.1||(p.x-center)*(q.x-center)>=0)continue
      rows.push({y:p.y,mid:(p.x+q.x)/2,width:Math.max(1,Math.abs(p.x-q.x))})
    }
  }
  rows.sort((a,b)=>a.y-b.y)
  if(!rows.length||rows.at(-1).y-rows[0].y<1)return
  return y=>{
    let l=0,h=rows.length-1
    while(h-l>1){
      const m=(l+h)>>1
      if(rows[m].y<=y)l=m
      else h=m
    }
    const a=rows[l],b=rows[h]
    const t=Math.min(1,Math.max(0,(y-a.y)/(b.y-a.y||1)))
    return {width:a.width+(b.width-a.width)*t,mid:a.mid+(b.mid-a.mid)*t}
  }
}

// X travels once around the sleeve. The middle of the draft lies on the
// outside of the arm and both side edges meet underneath. Transport that
// direction from the chest to the elbow, then round the elbow without
// independently picking a new front axis (which can flip the cuff).
export function sleeveLayout(pattern,panel,body,frame,center,origin,sx,sy,extra){
  const left=panel.placement==='leftArm',sign=left?1:-1
  const joints=sleeveJoints(body,frame)
  const shoulder=joints?.[left?0:1]??new Vector3(sign*.17,1.4,0)
  const elbow=joints?.[left?3:5]??shoulder.clone().setX(shoulder.x+sign*.25)
  const wrist=joints?.[left?4:6]??elbow.clone().setX(elbow.x+sign*.23)
  const lateral=new Vector3(sign,0,0),up=new Vector3(0,1,0)
  if(joints?.[0]&&joints[1]&&joints[2]){
    lateral.subVectors(shoulder,joints[left?1:0]).normalize()
    up.subVectors(shoulder,joints[2]).projectOnPlane(lateral).normalize()
  }
  const upper=elbow.clone().sub(shoulder),lower=wrist.clone().sub(elbow)
  const length=upper.length(),blend=.45*Math.min(length,lower.length())
  upper.normalize();lower.normalize()
  up.applyQuaternion(new Quaternion().setFromUnitVectors(lateral,upper))
  const tangent=new Vector3().crossVectors(up,upper)
  const bend=new Quaternion().setFromUnitVectors(upper,lower)
  const turn=new Quaternion(),point=new Vector3(),axis=new Vector3()
  const nominal={width:Math.max(1,...panel.points.map(p=>2*Math.abs(p.x-center))),mid:center}
  const seam=sideSeam(pattern,panel,center)
  const rotation=(panel.rotation||0)*Math.PI/180
  return (dx,dy)=>{
    const d=dy*sy-length
    const t=blend?Math.min(1,Math.max(0,.5+d/(2*blend))):Number(d>0)
    // Quadratic fillet, tangent to the upper arm and forearm at its ends.
    const v=t===1?d:blend*t*t
    axis.copy(elbow).addScaledVector(upper,d-v).addScaledVector(lower,v)
    const {mid,width}=seam?.(dy+origin)??nominal
    const a=2*Math.PI*(dx+center-mid)/width+rotation
    const radius=width*sx/(2*Math.PI)+extra
    point.copy(up).multiplyScalar(Math.cos(a)).addScaledVector(tangent,Math.sin(a))
    return point.multiplyScalar(radius).applyQuaternion(turn.identity().slerp(bend,t)).add(axis)
  }
}

// The body and sleeve use different starting surfaces. Before NeDO welds
// their seams, move the sleeve cap to the actual armhole and diffuse the
// correction over nearby rows. A single stretched row becomes part of the
// solver's rest shape and stays distorted throughout playback.
export function joinSleeves(pattern,{positions,indices,panelIds,seams}){
  const sleeves=pattern.panels.map(armPanel)
  if(!sleeves.some(Boolean))return
  const fixed=new Uint8Array(panelIds.length)
  const offset=new Float32Array(positions.length)
  let joined=false
  for(const [i,j,{strength}] of seams){
    if(!strength||sleeves[panelIds[i]]===sleeves[panelIds[j]])continue
    const [a,b]=sleeves[panelIds[i]]?[i,j]:[j,i]
    fixed[a]=1;joined=true
    for(let k=0;k<3;k++)offset[a*3+k]=positions[b*3+k]-positions[a*3+k]
  }
  if(!joined)return
  const links=Array.from(panelIds,id=>sleeves[id]?[]:null)
  for(let i=0;i<indices.length;i+=3){
    if(!links[indices[i]])continue
    for(let j=0;j<3;j++){
      const a=indices[i+j],b=indices[i+(j+1)%3]
      links[a].push(b);links[b].push(a)
    }
  }
  for(let pass=0;pass<16;pass++)for(let i=0;i<links.length;i++){
    const adj=links[i]
    if(!adj||fixed[i])continue
    let x=0,y=0,z=0
    for(const j of adj){x+=offset[j*3];y+=offset[j*3+1];z+=offset[j*3+2]}
    const w=1/(adj.length+.25)
    offset[3*i]=x*w;offset[3*i+1]=y*w;offset[3*i+2]=z*w
  }
  for(let i=0;i<positions.length;i++)positions[i]+=offset[i]
}

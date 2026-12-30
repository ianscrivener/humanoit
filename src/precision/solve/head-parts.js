// Split the shared head topology into the skin a viewer can see, the oral
// pocket behind the lips and the lining behind the lids. The split comes from
// the template alone, so a fitted head can never relabel a difficult patch.
import {BufferAttribute,BufferGeometry,DoubleSide,Matrix4,Ray,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {HEAD} from '../../head/archive.js'
import {posedJaws} from '../../head/dental-frame.js'
import {restDentition} from '../../head/dental-envelope.js'
import {tongueFit} from '../../head/tongue-fit.js'
import {lipSeam} from '../../lips/seam.js'
import {point} from './surface.js'

export const SKIN=0,ORAL=1,LID=2

export function meshOf(position,index){
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(position,3))
  g.setIndex(new BufferAttribute(index instanceof Uint32Array?index:Uint32Array.from(index),1))
  return g
}

function neighbours(triangles,n){
  const links=Array.from({length:n},()=>new Set())
  for(let i=0;i<triangles.length;i+=3)for(let j=0;j<3;j++){
    const a=triangles[i+j],b=triangles[i+(j+1)%3]
    links[a].add(b);links[b].add(a)
  }
  return links
}

// The published seam samples are a few edges apart. Join them along the
// surface so that the loop separates the two sides of the lips completely.
export function trace(links,p,from,to){
  const cost=new Map([[from,0]]),back=new Map(),done=new Set()
  const gap=(a,b)=>Math.hypot(p[3*a]-p[3*b],p[3*a+1]-p[3*b+1],p[3*a+2]-p[3*b+2])
  while(true){
    let at=-1,best=Infinity
    for(const [i,d] of cost)if(!done.has(i)&&d<best){best=d;at=i}
    if(at<0)throw Error('Open lip seam')
    if(at===to)break
    done.add(at)
    for(const i of links[at]){
      const d=best+gap(at,i)
      if(d<(cost.get(i)??Infinity)){cost.set(i,d);back.set(i,at)}
    }
  }
  const out=[to]
  while(out.at(-1)!==from)out.push(back.get(out.at(-1)))
  return out
}

// Below this line the shape belongs to the body and its neck controls.
export const inNeck=(y,z)=>y<Math.max(-146,Math.min(-68,-68-.62*(z+115)))
function region(x,y,z){
  const side=x<0?'Right':'Left'
  x=Math.abs(x)
  if(inNeck(y,z))return 'Neck'
  if(x>=70&&y>=-52&&y<=20&&z>=-92&&z<=-26)return side+' ear'
  if(y>=60)return 'Crown'
  if(z<=-95)return 'Back'
  // Bands of the slider solver, in the same frame, without its gaps.
  const v=y+2,w=z+55
  if(v< -131)return 'Neck'
  if(v< -108&&w<72)return 'Throat'
  if(v< -96&&w<87&&x<33)return 'Under chin'
  if(w<32)return v< -55&&z>-28?'Jaw':'Sides'
  if(v< -78&&x<29&&w>=87)return 'Chin'
  if(v< -55&&(w<100||x>=27))return 'Jaw'
  if(v< -53&&x<27)return 'Lips'
  if(v< -39&&x<19)return 'Philtrum'
  if(v< -29&&v>=-41&&x<20)return 'Nose base'
  if(v<8&&x<15)return 'Nose'
  if(v< -11)return 'Cheeks'
  if(v>=16&&v<=36&&x>=12&&x<=58&&w>80)return 'Brows'
  if(v>=-11&&v<16&&x>=12&&x<=55&&w>86)return 'Eyes'
  if(v>=8&&v<=24&&x<13)return 'Glabella'
  if(v>16&&x<60)return 'Forehead'
  return 'Sides'
}

const cache=new WeakMap()
export function headParts(data,rig){
  if(cache.has(data))return cache.get(data)
  const {anchor}=data,all=[]
  for(let i=0;i<data.triangles.length;i+=3){
    const [a,b,c]=data.triangles.subarray(i,i+3)
    if(Math.max(a,b,c)<HEAD)all.push(a,b,c)
  }
  const links=neighbours(all,HEAD),kind=new Uint8Array(HEAD),seam=new Set()
  for(const path of lipSeam)for(const side of [i=>i,i=>rig.mirrorVertex(i)]){
    for(let k=1;k<path.length;k++)for(const i of trace(links,anchor,side(path[k-1]),side(path[k])))seam.add(i)
  }
  // Everything the outer skin cannot reach without crossing the seam.
  const reached=new Uint8Array(HEAD),queue=[17088]
  reached[17088]=1
  for(const i of queue)for(const j of links[i])if(!reached[j]&&!seam.has(j)){reached[j]=1;queue.push(j)}
  for(let i=0;i<HEAD;i++)if(!reached[i]&&!seam.has(i))kind[i]=ORAL
  const rest=rig.apply({positions:anchor},{preset:'neutral'}).head

  // With the globes in place the lining behind the lids cannot be seen.
  const p=new Float32Array(3*HEAD)
  for(let i=0;i<HEAD;i++)point(anchor,i).toArray(p,3*i)
  const globes=['eyeLeft','eyeRight'].map(key=>globe(rest[key]))
  const solid=[...p],faces=all.slice()
  for(const key of ['eyeLeft','eyeRight']){
    const start=solid.length/3
    for(let i=0;i<rest[key].length/3;i++)solid.push(...point(rest[key],i).toArray())
    for(const i of rest.layout[key])faces.push(start+i)
  }
  const whole=meshOf(new Float32Array(solid),faces),v=new Vector3(),normal=new Vector3()
  whole.computeVertexNormals()
  const skin=new MeshBVH(whole,{indirect:true})
  for(let i=0;i<HEAD;i++){
    if(kind[i]||!globes.some(g=>v.fromArray(p,3*i).distanceTo(g.center)<g.radius+7))continue
    if(!exposed(skin,v.fromArray(p,3*i),normal.fromBufferAttribute(whole.attributes.normal,i)))kind[i]=LID
  }
  // Deep lid folds are also out of sight. Only the pocket is lining.
  const pockets=[],seen=new Uint8Array(HEAD)
  for(let i=0;i<HEAD;i++)if(kind[i]===LID&&!seen[i]){
    const part=[i]
    seen[i]=1
    for(const j of part)for(const k of links[j])if(kind[k]===LID&&!seen[k]){seen[k]=1;part.push(k)}
    pockets.push(part)
  }
  pockets.sort((a,b)=>b.length-a.length)
  for(const part of pockets.slice(2))for(const i of part)kind[i]=SKIN
  const outer=[],oral=[],lining=[]
  for(let i=0;i<all.length;i+=3){
    const k=Math.max(kind[all[i]],kind[all[i+1]],kind[all[i+2]])
    ;(k===SKIN?outer:k===ORAL?oral:lining).push(all[i],all[i+1],all[i+2])
  }
  // The wet rolls on either side of the seam. A scan with parted lips shows
  // them and the space between them from the front.
  const rim=new Set(seam)
  for(let ring=0;ring<2;ring++)for(const i of [...rim])for(const j of links[i])rim.add(j)
  const regions=[],hidden=new Uint8Array(outer.length/3)
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),n=new Vector3(),m=new Vector3()
  for(let i=0;i<outer.length;i+=3){
    a.fromArray(p,3*outer[i]);b.fromArray(p,3*outer[i+1]);c.fromArray(p,3*outer[i+2])
    m.copy(a).add(b).add(c).divideScalar(3)
    n.copy(b).sub(a).cross(c.sub(a)).normalize()
    regions.push([0,1,2].some(k=>rim.has(outer[i+k]))?'Lip seam':region(m.x,m.y,m.z))
    // The lining and the globes block the view into a closed mouth or lid.
    hidden[i/3]=+!exposed(skin,m,n)
  }
  const parts={kind,seam,links,globes,regions,hidden,
    outer:Uint32Array.from(outer),oral:Uint32Array.from(oral),lining:Uint32Array.from(lining)}
  cache.set(data,parts)
  return parts
}

export function globe(eye,at=point){
  const center=new Vector3(),n=eye.length/3
  const lo=new Vector3(Infinity,Infinity,Infinity),hi=lo.clone().negate()
  for(let i=0;i<n;i++){const v=at(eye,i);lo.min(v);hi.max(v)}
  center.copy(lo).add(hi).multiplyScalar(.5)
  let radius=0
  for(let i=0;i<n;i++)radius=Math.max(radius,at(eye,i).distanceTo(center))
  return {center,radius}
}

// Directions a camera could take around a head, including from below.
const looks=[]
for(const tilt of [0,45,-45,85])for(const yaw of tilt===85?[0]:[0,45,90,135,180,225,270,315]){
  const a=yaw*Math.PI/180,b=tilt*Math.PI/180
  looks.push(new Vector3(Math.sin(a)*Math.cos(b),Math.sin(b),Math.cos(a)*Math.cos(b)))
}
const probe=new Ray()
// True when one of them sees the point. A caller can ask more of that view.
export function exposed(bvh,p,n,accept=()=>true){
  return looks.some(d=>{
    if(d.dot(n)<.17)return false
    probe.origin.copy(p).addScaledVector(n,.12);probe.direction.copy(d)
    return !bvh.raycastFirst(probe,DoubleSide)&&accept(d)
  })
}

// Everything that must stay behind the skin, exactly as the portrait poses
// it. Local head frame in metres, one indexed part per anatomical piece.
export function interior(head,parts){
  const shape=restDentition(head),jaws=posedJaws(head,head.teeth,shape)
  const v=new Vector3(),rows=[]
  shape.arches.forEach(({start,gums,wall,end},k)=>{
    const p=new Float32Array(shape.positions.length)
    for(let i=start;i<end;i++)v.fromArray(shape.positions,3*i).applyMatrix4(jaws[k]).toArray(p,3*i)
    const jaw=k?'lower ':'upper '
    for(const [name,lo,hi] of [[jaw+'teeth',start,gums],[jaw+'gum',gums,wall],['throat wall',wall,end]]){
      if(hi===lo)continue
      const index=[]
      for(let i=0;i<shape.indices.length;i+=3){
        const t=shape.indices[i]
        if(t>=lo&&t<hi)index.push(t,shape.indices[i+1],shape.indices[i+2])
      }
      rows.push({name,positions:p,index})
    }
  })
  const {toothUV:uv,teeth}=head.layout,cavity=new Float32Array(head.teeth.length)
  const fit=tongueFit(head,head.teeth,jaws,shape),seen=new Set(),tongue=[]
  for(let i=0;i<teeth.length;i+=3){
    const t=teeth.subarray(i,i+3)
    if(t.some(j=>uv[2*j+1]>=.6))continue
    tongue.push(...t)
    for(const j of t)if(!seen.has(j)){seen.add(j);fit(v,j).toArray(cavity,3*j)}
  }
  rows.push({name:'tongue',positions:cavity,index:tongue})
  rows.push({name:'mouth lining',positions:head.anchor,index:parts.oral})
  for(const [key,name,tri] of [['eyeLeft','left eyeball',head.layout.eyeLeft],['eyeRight','right eyeball',head.layout.eyeRight]])
    rows.push({name,positions:head[key],index:tri})
  return rows
}

// The body carries the head. Eyes, seams and regions are defined in the local
// template, so four face vertices that move with the skull give the transform.
const seats=[825,3896,17088,16642]
export function headFrameIn(positions,local,at=(p,i)=>new Vector3().fromArray(p,3*i)){
  const basis=p=>{
    const [o,a,b,c]=seats.map(i=>at(p,i))
    return new Matrix4().makeBasis(a.sub(o),b.sub(o),c.sub(o)).setPosition(o)
  }
  return basis(positions).multiply(basis(local).invert())
}
export function eyesInPose(head,positions){
  const m=headFrameIn(positions,head.anchor),v=new Vector3()
  return ['eyeLeft','eyeRight'].map(key=>{
    const p=head[key],out=new Float32Array(p.length)
    for(let i=0;i<p.length;i+=3)v.fromArray(p,i).applyMatrix4(m).toArray(out,i)
    return out
  })
}

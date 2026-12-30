// Attach the local facial hierarchy to a neutral body. Only the 27 shared
// body names are reused. A facial joint always remains independently posed.
import {fitDisplacements} from './alignment.js'
import * as T from 'three'
import {follower} from '../portrait/surface.js'
import {HEAD,LEFT,RIGHT,LIDS,LASH} from '../head/archive.js'
import {buildDentition} from '../head/dentition.js'
import {tongueFit} from '../head/tongue-fit.js'
import {posedJaws} from '../head/dental-frame.js'
import {frameVertices,headLandmarks} from '../epic/head-landmarks.js'
import {headFrame} from '../head/index.js'

const jointMap=(body,names)=>Int32Array.from(names,n=>body.jointNames.indexOf(n))
let dentitionCache
function dentition(config){
  const key=JSON.stringify(config)??''
  if(dentitionCache?.key!==key)dentitionCache={key,shape:buildDentition(config)}
  return dentitionCache.shape
}
function archReach(g,toLocal,arches,ref){
  return arches.map(({start,end})=>{
    let reach=0
    for(let i=start;i<end;i++){
      ref.fromBufferAttribute(g.attributes.position,i).applyMatrix4(toLocal)
      reach=Math.max(reach,Math.abs(ref.x),Math.abs(ref.y),Math.abs(ref.z))
    }
    return reach
  })
}
function negligible(change,reach,gain){
  const e=change.elements
  let deviation=0
  for(let k=0;k<16;k++)deviation=Math.max(deviation,Math.abs(e[k]-(k%5===0)))
  if(!Number.isFinite(reach)||!Number.isFinite(gain)||!(deviation<1e-3))return false
  return (deviation*(3*reach+1)*(reach+3)+1e-15*(reach+1)*16)*Math.max(1,gain)<5e-8
}
// The portrait follower refits its four landmarks for each expression.
// Uncoupled eyes, teeth and lash cards move by that small change of basis
// in addition to their local sculpt. Keep this in the exported shape too.
function accessoryFrames(b,m,space){
  const frames=new WeakMap(),group=new T.Group(),align=follower(b.anchor,group)
  const surface=new Float32Array(HEAD*3),anchors=[surface.slice(),surface.slice()]
  const rot=new T.Matrix3().setFromMatrix4(space.root),u=new T.Vector3(),v=u.clone()
  let index=0
  return delta=>{
    if(frames.has(delta))return frames.get(delta)
    const anchor=anchors[index^=1]
    for(const id of frameVertices){
      const j=3*id
      u.fromArray(delta,j)
      v.fromArray(m.head.anchor,j).add(u).toArray(anchor,j)
      u.applyMatrix3(rot).add(v.fromArray(m.positions,j)).toArray(surface,j)
    }
    align(surface,anchor)
    const frame=group.matrix.clone()
    frames.set(delta,frame)
    return frame
  }
}
function basis(b,m,face){
  const group=new T.Group()
  follower(b.anchor,group)(m.positions,m.head.anchor)
  const a=face.transform
  const native=new T.Matrix4().set(...a,0,0,0,1)
  native.premultiply(new T.Matrix4().makeScale(.01,.01,.01))
  const frame=group.matrix.clone().multiply(native)
  const orient=new T.Quaternion(),s=new T.Vector3()
  frame.decompose(new T.Vector3(),orient,s)
  orient.normalize()
  const root=m.rest.headProjection?new T.Matrix4().fromArray(m.rest.headProjection):
    headFrame(m.restPositions,headLandmarks).multiply(headFrame(b.anchor,headLandmarks).invert())
  const scale=(s.x+s.y+s.z)/3
  // The follower seats each accessory at rest. In a coupled head, skinning
  // transports eye and tooth displacements with the fitted face. Lash
  // ribbons stay in the local portrait frame in both modes.
  const faceEnd=m.rest.attachmentTransform?LIDS:HEAD
  return {frame,orient,scale,model:group.matrix,root,faceEnd}
}
export function joinRig(base,b,m,settings){
  if(!m.head||m.head.inspectTeeth||m.head.raw.some(Boolean))throw Error('The neutral head is required for rig assembly.')
  const face=b.head.binding(settings)
  const {bones,root}=base,count=bones.length
  const map=jointMap(b,face.jointNames),unique=[],reused=[]
  const space=basis(b,m,face)
  const expressionFrame=accessoryFrames(b,m,space)
  const p=new T.Vector3(),q=new T.Quaternion(),r=new T.Quaternion(),e=new T.Euler(0,0,0,'ZYX')
  const scale=new T.Vector3(1,1,1),local=new T.Matrix4()
  const turn=Math.PI/180,weights=face.skinWeights
  for(let i=0;i<map.length;i++){
    if(map[i]!==-1){reused.push(i);continue}
    const j=i*9
    const name=face.jointNames[i]
    const parent=face.parents[i]
    if(!name.startsWith('FACIAL_')||parent>=i||map[parent]<0)throw Error('The local face hierarchy is incompatible.')
    map[i]=bones.length
    const bone=new T.Bone(),mother=bones[map[parent]]
    bone.name=name
    mother.add(bone)
    if(map[parent]<count){
      // The root of each neck or face branch bridges two coordinate systems.
      p.fromArray(face.joints,3*i).applyMatrix4(space.frame)
      const a=face.bindRot
      const basis=new T.Matrix4().set(a[j],a[j+1],a[j+2],0,a[j+3],a[j+4],a[j+5],0,a[j+6],a[j+7],a[j+8],0,0,0,0,1)
      q.setFromRotationMatrix(basis).premultiply(space.orient).normalize()
      local.compose(p,q,scale).premultiply(mother.matrixWorld.clone().invert())
      local.decompose(bone.position,bone.quaternion,bone.scale)
    }else{
      const v=face.bindLocal
      bone.position.fromArray(v,j).multiplyScalar(space.scale)
      bone.quaternion.setFromEuler(e.set(v[j+3]*turn,v[j+4]*turn,v[j+5]*turn))
    }
    bones.push(bone);unique.push(i)
  }
  if(reused.length!==27||unique.length!==843)throw Error('Unexpected number of shared head and body joints.')
  root.updateMatrixWorld(true)
  base.skeleton.dispose()
  const skeleton=new T.Skeleton(bones)
  const bind=bones.map(j=>({position:j.position.clone(),quaternion:j.quaternion.clone(),scale:j.scale.clone()}))
  const values=new Float32Array(870*9)
  // The source rig applies translations in centimetres and incremental XYZ
  // Euler angles in degrees after the neutral rotations.
  const bridges=new Map()
  for(const i of unique){
    const k=map[face.parents[i]]
    if(k>=count)continue
    const parent=bones[k]
    parent.matrixWorld.decompose(p,r,scale)
    r.invert().multiply(space.orient)
    q.setFromRotationMatrix(new T.Matrix4().fromArray(faceParentMatrix(face,i)))
    bridges.set(i,{rotation:r.multiply(q).normalize().clone(),factor:1/scale.x})
  }
  const correct=fitDisplacements(bones,map,unique,count,space,face,m,skeleton)
  function expression(raw,transfer){
    const d=face.channels(raw,values)
    for(const i of unique){
      const j=i*9,k=map[i],a=bind[k],bone=bones[k]
      p.fromArray(d,j)
      const bridge=bridges.get(i)
      if(bridge)p.applyQuaternion(bridge.rotation).multiplyScalar(bridge.factor)
      bone.position.copy(a.position).addScaledVector(p,space.scale)
      q.setFromEuler(e.set(d[j+3]*turn,d[j+4]*turn,d[j+5]*turn))
      bone.quaternion.multiplyQuaternions(a.quaternion,q)
      bone.scale.set(a.scale.x*(1+d[j+6]),a.scale.y*(1+d[j+7]),a.scale.z*(1+d[j+8]))
    }
    correct(raw,transfer)
  }
  // Source skin weights are not sorted. Gather each sparse row once, add
  // repeated joint IDs, then keep the four strongest for Three's skinning.
  const cache=new Array(LIDS+LASH)
  const full=new Array(LIDS+LASH)
  let trimmed=0
  function influences(id){
    if(cache[id])return cache[id]
    const row=new Map()
    const add=(k,v)=>{if(v>0)row.set(k,v+(row.get(k)||0))}
    const mask=id<HEAD?face.mask[id]:1
    let covered=0
    for(let z=face.skinOffsets[id];z<face.skinOffsets[id+1];z++){
      const k=map[face.skinIds[z]]
      if(id<HEAD&&k<count)continue
      const w=weights[z]*mask
      add(k,w);covered+=w
    }
    if(id<HEAD&&covered<.999999){
      const {offsets,jointIds,weights}=m.skin
      for(let z=offsets[id];z<offsets[id+1];z++)add(jointIds[z],weights[z]*(1-covered))
    }
    if(!row.size)add(b.jointNames.indexOf('head'),1)
    const order=[...row].sort((a,b)=>b[1]-a[1]||a[0]-b[0])
    full[id]=order
    const top=order.slice(0,4).map(a=>a.slice())
    const sum=top.reduce((s,item)=>s+item[1],0)
    if(order.length>4)trimmed++
    for(const k of top)k[1]/=sum
    return cache[id]=top
  }
  const mapping=new Map(),bodyRows=[]
  function skin(g,name,shapes){
    const ids=layouts(name,g,m,b)
    if(!ids)return false
    const n=g.attributes.position.count
    if(ids.length!==n)throw Error('The '+name+' binding layout and geometry disagree.')
    const joints=g.attributes.skinIndex?.array??new Uint16Array(n*4)
    const values=g.attributes.skinWeight?.array??new Float32Array(n*4)
    for(let v=0;v<n;v++){
      const id=ids[v]
      const a=id<0?bodyRows[b.baseIndex[v]]:influences(id)
      if(!a)continue
      for(let i=0;i<4;i++){
        joints[4*v+i]=a[i]?.[0]??0
        values[4*v+i]=a[i]?.[1]??0
      }
    }
    g.setAttribute('skinIndex',new T.BufferAttribute(joints,4))
    g.setAttribute('skinWeight',new T.BufferAttribute(values,4))
    mapping.set(name,ids)
    if(shapes?.length){
      const fixed=ids.some(id=>id>=0&&id<space.faceEnd)
      const rot=new T.Matrix3().setFromMatrix4(space.root)
      const ref=new T.Vector3(),travel=ref.clone()
      const cards=g.userData.lashBindings
      const attrs=[]
      let zero
      // The procedural teeth do not share DNA vertex order. Move each arch
      // by the same rigid transform used for that expression in the editor.
      const dental=g.userData.dental
      const toLocal=dental&&space.model.clone().invert()
      const shape=dental&&dentition(m.head.dentition)
      const restJaws=dental&&posedJaws(m.head,m.head.teeth,shape)
      const fitBase=dental&&tongueFit(m.head,m.head.teeth,restJaws,shape)
      const inverseJaws=dental&&restJaws.map(j=>j.clone().invert())
      const restChange=dental&&restJaws.map((j,k)=>j.clone().multiply(inverseJaws[k]))
      const reach=dental&&fixed&&archReach(g,toLocal,dental.arches,ref)
      const gain=Math.hypot(...rot.elements)
      const teeth=m.head.teeth
      for(const {name:key,delta} of shapes){
        const frame=fixed?null:expressionFrame(delta)
        let a=null
        const put=i=>p.toArray(a??=new Float32Array(n*3),3*i)
        if(dental){
          let still=true
          for(let i=0,o=HEAD*3;i<teeth.length;i++)if(delta[o+i]!==0){still=false;break}
          const moved=still?teeth:teeth.map((x,i)=>x+delta[HEAD*3+i])
          const movedJaws=still?restJaws:posedJaws(m.head,moved,shape)
          const fitPose=still?null:tongueFit(m.head,moved,movedJaws,shape)
          dental.arches.forEach(({start,end},k)=>{
            const change=still?restChange[k]:movedJaws[k].clone().multiply(inverseJaws[k])
            if(fixed&&still&&negligible(change,reach[k],gain))return
            for(let i=start;i<end;i++){
              ref.fromBufferAttribute(g.attributes.position,i).applyMatrix4(toLocal)
              p.copy(ref).applyMatrix4(change)
              if(fixed)p.sub(ref).applyMatrix3(rot)
              else p.applyMatrix4(frame).sub(ref.applyMatrix4(space.model))
              if(p.lengthSq()>1e-14)put(i)
            }
          })
          if(!(fixed&&still))for(let i=dental.arches[1].end;i<n;i++){
            const id=ids[i]-HEAD
            fitBase(ref,id)
            if(still)p.copy(ref)
            else fitPose(p,id)
            if(fixed)p.sub(ref).applyMatrix3(rot)
            else p.applyMatrix4(frame).sub(ref.applyMatrix4(space.model))
            if(p.lengthSq()>1e-14)put(i)
          }
        }else for(let i=0;i<n;i++){
          const id=ids[i]
          if(id<0)continue
          const j=id*3
          if(fixed){
            if(delta[j]||delta[j+1]||delta[j+2]){p.fromArray(delta,j).applyMatrix3(rot);put(i)}
          }else{
            if(id<LIDS){
              if(id<LEFT)ref.fromArray(m.head.teeth,j-3*HEAD)
              else if(id<RIGHT)ref.fromArray(m.head.eyeLeft,j-3*LEFT)
              else ref.fromArray(m.head.eyeRight,j-3*RIGHT)
            }else ref.fromArray(m.head.lashes,j-3*LIDS)
            p.fromArray(delta,j).add(ref).applyMatrix4(frame).sub(ref.applyMatrix4(space.model))
            if(cards){
              // fitLashCards translates each whole column by skin minus
              // guide root. Apply the change of that translation as well
              // as the animated guide's own bend in its moving frame.
              const {guide,j:left,k:right,u}=cards[i]
              ref.fromArray(m.head.lashes,3*guide)
              travel.fromArray(delta,3*(LIDS+guide)).add(ref).applyMatrix4(frame).sub(ref.applyMatrix4(space.model))
              p.sub(travel)
              p.add(travel.fromArray(delta,left).lerp(ref.fromArray(delta,right),u).applyMatrix3(rot))
            }
            if(p.lengthSq()>1e-14)put(i)
          }
        }
        const attr=new T.BufferAttribute(a??(zero??=new Float32Array(n*3)),3)
        attr.name=key
        attrs.push(attr)
      }
      g.morphAttributes.position=attrs
      g.morphTargetsRelative=true
    }
    return true
  }
  const {parents,fieldOffsets,fieldIds,fieldGains}=face
  const motionField=fieldOffsets&&{parents,fieldOffsets,fieldIds,fieldGains}
  return {root,bones,skeleton,bind,count,map,unique,reused,expression,skin,space,mapping,full,influences,bodyRows,motionField,
    segmentDrivers:b.segmentDrivers,
    get stats(){return {joints:bones.length,body:count,face:map.length,shared:reused.length,trimmed}}}
}
function faceParentMatrix(face,i){
  const j=9*face.parents[i],a=face.bindRot
  return [a[j],a[j+3],a[j+6],0,a[j+1],a[j+4],a[j+7],0,a[j+2],a[j+5],a[j+8],0,0,0,0,1]
}

function layouts(name,g,m,b){
  const count=g.attributes.position.count
  const from=(key,start)=>Int32Array.from(key,v=>v+start)
  if(name==='Fitted body')return Int32Array.from(b.baseIndex,id=>id<HEAD?id:-1)
  if(name==='Teeth'){
    const {arches,cavity}=g.userData.dental
    const ids=new Int32Array(count)
    arches.forEach(({start,end},k)=>ids.fill(HEAD+m.head.layout.jaws[k].ids[0],start,end))
    ids.set(from(cavity,HEAD),arches[1].end)
    return ids
  }
  if(name==='Eyelash cards')return from(m.head.layout.lashAtlas.vertex,LIDS)
  if(name==='Left eye'||name==='Right eye')return Int32Array.from({length:count},(_,i)=>i+(name==='Left eye'?LEFT:RIGHT))
  if(name==='Individual brow hairs'||name==='Articulated lashes'){
    const brow=name==='Individual brow hairs',step=brow?14:22
    const ref=brow?m.positions:m.head.lashes
    const coords=new Float32Array(brow?HEAD*3:ref.length)
    if(brow)coords.set(ref.subarray(0,HEAD*3))
    else{
      const group=new T.Group()
      follower(b.anchor,group)(m.positions,m.head.anchor)
      const v=new T.Vector3()
      for(let i=0;i<ref.length;i+=3)v.fromArray(ref,i).applyMatrix4(group.matrix).toArray(coords,i)
    }
    const ids=new Int32Array(count),pos=g.attributes.position.array,nearest=nearestPoint(coords)
    // Bind a whole ribbon at one common root. Both edges follow the same
    // source point and retain the strand's taper while the face moves.
    for(let i=0;i<count;i+=step){
      const x=.5*(pos[i*3]+pos[i*3+3]),y=.5*(pos[i*3+1]+pos[i*3+4]),z=.5*(pos[i*3+2]+pos[i*3+5])
      const k=nearest(x,y,z)
      ids.fill((brow?0:LIDS)+k,i,i+step)
    }
    return ids
  }
}

function scan(coords,x,y,z){
  let best=Infinity,k=0
  for(let j=0;j<coords.length;j+=3){
    const d=(coords[j]-x)**2+(coords[j+1]-y)**2+(coords[j+2]-z)**2
    if(d<best){best=d;k=j/3}
  }
  return k
}
function nearestPoint(coords){
  const count=coords.length/3,lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  for(let j=0;j<coords.length;j++){
    const v=coords[j],a=j%3
    if(!Number.isFinite(v))return (x,y,z)=>scan(coords,x,y,z)
    if(v<lo[a])lo[a]=v
    if(v>hi[a])hi[a]=v
  }
  if(count<64)return (x,y,z)=>scan(coords,x,y,z)
  const extent=hi.map((v,a)=>v-lo[a]),largest=Math.max(...extent)
  let size=Math.max(largest/256,Math.cbrt(extent.reduce((s,e)=>s*Math.max(e,largest/256),1)/count))||1
  let dims=extent.map(e=>Math.min(256,Math.max(1,Math.ceil(e/size))))
  while(dims[0]*dims[1]*dims[2]>2*count+8){
    size*=1.25
    dims=extent.map(e=>Math.min(256,Math.max(1,Math.ceil(e/size))))
  }
  const [nx,ny]=dims,cells=dims[0]*dims[1]*dims[2]
  const cell=(v,a)=>Math.min(dims[a]-1,Math.max(0,Math.floor((v-lo[a])/size)))
  const start=new Int32Array(cells+1),order=new Int32Array(count),home=new Int32Array(count)
  for(let i=0;i<count;i++){
    const j=3*i
    home[i]=cell(coords[j],0)+nx*(cell(coords[j+1],1)+ny*cell(coords[j+2],2))
    start[home[i]+1]++
  }
  for(let c=0;c<cells;c++)start[c+1]+=start[c]
  const fill=start.slice(0,cells)
  for(let i=0;i<count;i++)order[fill[home[i]]++]=i
  return (x,y,z)=>{
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))return scan(coords,x,y,z)
    const q=[x,y,z],c=[cell(x,0),cell(y,1),cell(z,2)]
    let best=Infinity,k=0
    function visit(gx,gy,gz){
      const id=gx+nx*(gy+ny*gz)
      for(let t=start[id];t<start[id+1];t++){
        const i=order[t],j=3*i
        const d=(coords[j]-x)**2+(coords[j+1]-y)**2+(coords[j+2]-z)**2
        if(d<best||d===best&&i<k){best=d;k=i}
      }
    }
    for(let r=0;;r++){
      const x0=Math.max(0,c[0]-r),x1=Math.min(dims[0]-1,c[0]+r)
      const y0=Math.max(0,c[1]-r),y1=Math.min(dims[1]-1,c[1]+r)
      const z0=Math.max(0,c[2]-r),z1=Math.min(dims[2]-1,c[2]+r)
      for(let gz=z0;gz<=z1;gz++)for(let gy=y0;gy<=y1;gy++){
        const shell=Math.abs(gz-c[2])===r||Math.abs(gy-c[1])===r
        if(shell)for(let gx=x0;gx<=x1;gx++)visit(gx,gy,gz)
        else{
          if(c[0]-r>=0)visit(c[0]-r,gy,gz)
          if(r&&c[0]+r<dims[0])visit(c[0]+r,gy,gz)
        }
      }
      let bound=Infinity
      for(let a=0;a<3;a++){
        if(c[a]-r>0)bound=Math.min(bound,q[a]-(lo[a]+(c[a]-r)*size))
        if(c[a]+r<dims[a]-1)bound=Math.min(bound,lo[a]+(c[a]+r+1)*size-q[a])
      }
      if(bound===Infinity||bound>0&&bound*bound>best*(1+1e-9))return k
    }
  }
}

import {mirroredDab} from './symmetry.js'
import {Vector3} from 'three'
import {smooth,topology} from '../math/mesh.js'
import {HEAD} from './archive.js'
import {fairSurface,hinges} from './fairing.js'
import {maxRelaxMm,relaxWeight} from './smoothing.js'

// Only follow welded head edges. Two sides of a crease can be fractions of
// a millimetre apart in space and belong to different surface patches.
const graphs=new WeakMap()
function graph(indices,n){
  const previous=graphs.get(indices)
  if(previous?.n===n)return previous
  const faces=[]
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2]
    if(a<n&&b<n&&c<n)faces.push(a,b,c)
  }
  const result={n,faces,...topology(n,faces)}
  result.edges=hinges(result)
  graphs.set(indices,result)
  return result
}

// Reject a step before it turns a triangle inside out or collapses a thin
// strip at the edge of a protected feature.
function safeStep(rows,{offsets,neighbors},before,after){
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),u=new Vector3(),v=new Vector3()
  function cross(p,i,j,k,out){
    a.fromArray(p,3*i)
    return out.crossVectors(b.fromArray(p,3*j).sub(a),c.fromArray(p,3*k).sub(a))
  }
  for(const {id} of rows)for(let k=offsets[id];k<offsets[id+1];k+=2){
    const j=neighbors[k],l=neighbors[k+1]
    cross(before,id,j,l,u);cross(after,id,j,l,v)
    if(u.dot(v)<.55*u.lengthSq())return false
  }
  return true
}

const zero=[0,0,0]
// Normalize signed zero too, so in-memory offsets match their JSON replay.
const round=x=>Math.round(x*1e5)/1e5||0

// Positions are the assembled neutral surface in mm. Only the hit index is
// taken from the live pose. Store the inverse-projected difference from this
// surface, leaving the underlying anatomical and precision controls editable.
export function relaxStroke({positions,anchor,triangles,head,projection,pins,initial={}},
  {radius=12,strength=40,mirror=false,mode='Smooth'}={}){
  if(!Number.isFinite(radius)||radius<2||radius>40||!Number.isFinite(strength)||strength<1||strength>100||
    typeof mirror!=='boolean'||!['Smooth','Restore'].includes(mode))throw Error('Invalid smoothing brush.')
  const n=Math.min(HEAD,positions.length/3),mesh=graph(triangles,n)
  const det=projection.determinant()
  if(!Number.isFinite(det)||!det)throw Error('Cannot smooth this head projection.')
  const inverse=projection.clone().invert()
  const weights=new Float32Array(n)
  for(let i=0;i<n;i++)if(head.canDetail(i)&&!pins.has(i))weights[i]=relaxWeight(anchor,i)
  const canDab=i=>Number.isInteger(i)&&i>=0&&i<n&&weights[i]>0&&mesh.offsets[i]<mesh.offsets[i+1]
  const amount=strength/100,restore=mode==='Restore'
  const p=Float64Array.from(positions),next=p.slice()
  let current=initial,lastCenter,lastRows
  function footprint(center){
    if(center===lastCenter)return lastRows
    const rows=[],samples=new Map()
    function visit(seed,point){
      if(!canDab(seed))return
      const seen=new Uint8Array(n),queue=[seed],j=3*seed
      const [x,y,z]=point??[positions[j],positions[j+1],positions[j+2]]
      seen[seed]=1
      for(let q=0;q<queue.length;q++){
        const id=queue[q],i=3*id
        const d=Math.hypot(x-positions[i],y-positions[i+1],z-positions[i+2])
        if(d>=radius)continue
        const mask=smooth(radius,.17*radius,d)
        samples.set(id,Math.max(samples.get(id)??0,mask))
        for(let k=mesh.offsets[id];k<mesh.offsets[id+1];k++){
          const v=mesh.neighbors[k]
          if(!seen[v]&&weights[v]){seen[v]=1;queue.push(v)}
        }
      }
    }
    visit(center)
    if(mirror)mirroredDab(head,center,positions,visit)
    // A hold converges on one fixed surface. A move takes a fresh sample
    // at the new location, including the work already done by this stroke.
    for(const [id,gain] of samples)rows.push({id,mask:restore?gain:gain*weights[id]})
    if(!restore)fairSurface(p,mesh,rows,radius)
    for(const row of rows){
      const v=new Vector3().fromArray(current[row.id]??zero)
      if(restore)v.multiplyScalar(1-row.mask)
      else v.add(row.delta.applyMatrix3(inverse))
      row.target=v.clampLength(0,maxRelaxMm-.00001)
    }
    lastCenter=center
    lastRows=rows
    return rows
  }
  function dab(center,passes=1){
    if(!Number.isInteger(passes)||passes<1||passes>32)throw Error('Invalid smoothing pass count.')
    if(!canDab(center))return null
    const rows=footprint(center)
    next.set(p)
    const offsets={...current},change=new Vector3(),old=new Vector3(),point=new Vector3()
    for(let pass=0;pass<passes;pass++){
      let accepted=false
      for(let gain=amount;gain>=amount/16;gain*=.5){
        let changed=false
        for(const row of rows){
          const i=3*row.id
          old.fromArray(offsets[row.id]??zero)
          point.fromArray(p,i)
          change.copy(old).lerp(row.target,gain)
          change.set(round(change.x),round(change.y),round(change.z))
          if(restore&&change.length()<.0001)change.set(0,0,0)
          if(!change.equals(old))changed=true
          row.value=change.toArray()
          change.sub(old).applyMatrix3(projection).add(point).toArray(next,i)
        }
        if(!changed)break
        // Compare with the start of the entire stroke. Checking each small
        // pass in isolation could allow a gradual collapse over a long drag.
        if(!safeStep(rows,mesh,positions,next))continue
        for(const {id,value} of rows){
          if(value.some(Boolean))offsets[id]=value
          else delete offsets[id]
        }
        p.set(next);accepted=true
        break
      }
      if(!accepted)break
    }
    let count=0,peakMm=0
    for(const {id} of rows){
      const mm=change.fromArray(offsets[id]??zero).sub(old.fromArray(current[id]??zero)).applyMatrix3(projection).length()
      if(mm>0){count++;peakMm=Math.max(peakMm,mm)}
    }
    if(!count)return null
    current=offsets
    return {offsets,count,peakMm}
  }
  return {canDab,dab}
}

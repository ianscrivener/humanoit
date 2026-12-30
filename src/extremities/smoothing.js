import {Vector3} from 'three'
import {normals,topology} from '../math/mesh.js'

// A reconnection changes the valence of four vertices. With repeated
// compression sweeps that alone can drag a crease half a millimetre.
// Calibrate just the smoothing force at these corners. Every interior
// edge contributes two samples (one per face) to topology()'s ring.
// Keep the fitted mesh itself for sections, contact and collision tests.
const cache=new WeakMap()
function edgeMoments(rotations){
  if(!rotations?.length)return
  if(cache.has(rotations))return cache.get(rotations)
  const rows=new Map()
  function sample(i,j,weight){
    let row=rows.get(i)
    if(!row)rows.set(i,row={count:0,terms:[]})
    row.count+=weight
    row.terms.push(j*3,weight)
  }
  for(let k=0;k<rotations.length;k+=4){
    const a=rotations[k],c=rotations[k+1],b=rotations[k+2],d=rotations[k+3]
    sample(a,c,2);sample(c,a,2)
    sample(b,d,-2);sample(d,b,-2)
  }
  cache.set(rotations,rows)
  return rows
}

// Sum positions for fold relaxation, or displacements for the identity
// sculpt. Accumulate both the moment and its mass so a translation or a
// constant displacement stays constant, including at adjoining changes.
// Reuse the scratch result throughout the solve.
export function digitSmoothing({offsets,neighbors},rotations){
  const moments=edgeMoments(rotations)
  const out={x:0,y:0,z:0,count:0}
  return (i,p,rest)=>{
    const start=offsets[i],end=offsets[i+1]
    let x=0,y=0,z=0,count=end-start
    if(rest){
      for(let q=start;q<end;q++){
        const j=3*neighbors[q]
        x+=p[j]-rest[j];y+=p[j+1]-rest[j+1];z+=p[j+2]-rest[j+2]
      }
    }else{
      for(let q=start;q<end;q++){
        const j=3*neighbors[q]
        x+=p[j];y+=p[j+1];z+=p[j+2]
      }
    }
    const row=moments?.get(i)
    if(row){
      count+=row.count
      const {terms}=row
      for(let q=0;q<terms.length;q+=2){
        const j=terms[q],weight=terms[q+1]
        x+=weight*(rest?p[j]-rest[j]:p[j])
        y+=weight*(rest?p[j+1]-rest[j+1]:p[j+1])
        z+=weight*(rest?p[j+2]-rest[j+2]:p[j+2])
      }
    }
    // An isolated point must keep its current position or displacement.
    if(!count){
      const k=3*i
      x=rest?p[k]-rest[k]:p[k]
      y=rest?p[k+1]-rest[k+1]:p[k+1]
      z=rest?p[k+2]-rest[k+2]:p[k+2]
      count=1
    }
    out.x=x;out.y=y;out.z=z;out.count=count
    return out
  }
}

// An extreme toe turn uses the shortest relative spring length. Unlike
// the linear sums above, a minimum cannot be corrected after reduction.
// Bind only the affected flexor samples to their material springs.
export function flexorSprings({topology,edgeRotations},i){
  if(!topology)return
  const {offsets,neighbors}=topology
  const links=neighbors.subarray?.(offsets[i],offsets[i+1])??neighbors.slice(offsets[i],offsets[i+1])
  const row=edgeMoments(edgeRotations)?.get(i)
  if(!row)return links
  const {terms}=row
  let springs=Array.from(links)
  for(let k=0;k<terms.length;k+=2){
    const j=terms[k]/3
    if(terms[k+1]>0)springs.push(j,j)
    else springs=springs.filter(id=>id!==j)
  }
  return springs
}

// Toe-base relief and clearance are oriented in the same material frame
// as the fold. Flipping AC to BD in ABCD removes the opposite triangle's
// vector area from A and C and adds it to B and D. Integrate that exact
// difference over each fitted fan once, including non-planar quads.
const bindNormals=new WeakMap()
export function digitNormals(data){
  if(bindNormals.has(data))return bindNormals.get(data)
  const {anchor:p,triangles,edgeRotations:r}=data
  const normal=normals(p,triangles)
  bindNormals.set(data,normal)
  if(!r?.length)return normal
  const {offsets,neighbors}=data.topology??topology(p.length/3,triangles)
  const sums=new Map(),a=new Vector3(),b=new Vector3(),c=new Vector3()
  function area(i,j,k){
    a.fromArray(p,3*i)
    return b.fromArray(p,3*j).sub(a).cross(c.fromArray(p,3*k).sub(a))
  }
  function add(i,j,k,l,sign){
    let sum=sums.get(i)
    if(!sum){
      sum=new Vector3()
      for(let q=offsets[i];q<offsets[i+1];q+=2)sum.add(area(i,neighbors[q],neighbors[q+1]))
      sums.set(i,sum)
    }
    sum.addScaledVector(area(j,k,l),sign)
  }
  for(let k=0;k<r.length;k+=4){
    const a=r[k],c=r[k+1],b=r[k+2],d=r[k+3]
    add(a,b,c,d,1);add(c,d,a,b,1)
    add(b,c,d,a,-1);add(d,a,b,c,-1)
  }
  for(const [i,n] of sums)n.normalize().toArray(normal,3*i)
  return normal
}

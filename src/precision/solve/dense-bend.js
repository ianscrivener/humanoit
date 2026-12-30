// A satisfactory bound on single edges can still allow a sharp peak at a
// vertex: two neighbouring edges can tilt in opposite directions. Limit
// the *change* of the dihedral at each edge, leaving anatomy already in the
// template alone. Solve only along the measured ray at each vertex.
import {Vector3} from 'three'

// Linear variation of the signed angle across an edge a--b. Lifting the
// opposite corner changes a triangle's tilt by its normal travel divided
// by its altitude to the edge. Subtract the corresponding lift of a--b at
// the foot of the altitude. The two faces have opposite windings.
function hinges(base,t,direction,mobility){
  const count=base.length/3,seen=new Map(),rows=[]
  const a=new Vector3(),edge=new Vector3(),side=new Vector3(),n=new Vector3()
  const coefficient=(i,k)=>k*(n.x*direction[3*i]+n.y*direction[3*i+1]+n.z*direction[3*i+2])
  for(let f=0;f<t.length;f+=3)for(let k=0;k<3;k++){
    const i=t[f+k],j=t[f+(k+1)%3],c=t[f+(k+2)%3]
    const key=Math.min(i,j)*count+Math.max(i,j)
    if(!seen.has(key)){seen.set(key,c);continue}
    const d=seen.get(key)
    if(!(mobility[i]||mobility[j]||mobility[c]||mobility[d]))continue
    a.fromArray(base,3*i)
    edge.fromArray(base,3*j).sub(a)
    const span=edge.lengthSq()
    if(span<1e-6)continue
    const ids=[i,j,c,d],weights=[0,0,0,0]
    let sum=0
    for(let r=2;r<4;r++){
      side.fromArray(base,3*ids[r]).sub(a)
      const u=side.dot(edge)/span
      n.crossVectors(edge,side)
      const height=n.length()/Math.sqrt(span)
      n.normalize().multiplyScalar((r===2?1:-1)/Math.max(height,.05))
      weights[r]=coefficient(ids[r],1)
      weights[0]-=coefficient(i,1-u)
      weights[1]-=coefficient(j,u)
    }
    for(let h=0;h<4;h++)sum+=mobility[ids[h]]*weights[h]**2
    if(sum>1e-8)rows.push({ids,weights,sum})
  }
  return rows
}

export function limitBends(base,parts,scan,move,mask,strength,maxDistanceMm){
  const {direction,ids}=scan
  const mobility=new Float64Array(mask.length),travel=mobility.slice(),limit=mobility.slice()
  for(const i of ids){
    const j=3*i
    mobility[i]=mask[i]
    const v=move[j]*direction[j]+move[j+1]*direction[j+1]+move[j+2]*direction[j+2]
    travel[i]=v
    // A trough between two good hits can rise a little. An unmatched or
    // protected point has zero mobility, including through every pass.
    limit[i]=Math.min(mask[i]*strength*maxDistanceMm,Math.abs(v)+.45*mask[i]*strength)
  }
  const rows=hinges(base,parts.outer,direction,mobility)
  // Keep the 9° bound at unknown surfaces. Allow more bend only when
  // independent interior scan hits support both sides of the edge.
  // Alternate the projection order to avoid favouring either side. Fine
  // rows near the eyelids may need more passes to agree with broader ones.
  for(const row of rows){
    let sum=0,min=1
    for(const i of row.ids){
      const trust=Math.min(scan.trust?.[i]??0,mask[i])
      sum+=trust;min=Math.min(min,trust)
    }
    // Several corroborated rays across a fold are stronger evidence than
    // the single weakest ray. Never relax a boundary on a locked point.
    const support=Math.min(1,min*3)*(.6*sum/4+.4*min)
    row.allowance=.16+.56*support*strength
  }
  for(let pass=0;pass<64;pass++){
    let peak=0
    for(let r=0;r<rows.length;r++){
      const {ids,weights,sum,allowance}=rows[pass%2?rows.length-1-r:r]
      let bend=0
      for(let k=0;k<4;k++)bend+=weights[k]*travel[ids[k]]
      const excess=Math.abs(bend)-allowance
      if(excess<=0)continue
      peak=Math.max(peak,excess)
      const step=.9*Math.sign(bend)*excess/sum
      for(let k=0;k<4;k++){
        const i=ids[k]
        travel[i]=Math.max(-limit[i],Math.min(limit[i],travel[i]-step*weights[k]*mobility[i]))
      }
    }
    if(peak<.002)break
  }
  for(const i of ids)for(let k=3*i;k<3*i+3;k++)move[k]=direction[k]*travel[i]
}

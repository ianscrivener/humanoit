import {mirrorVertex} from './symmetry.js'

// A saved vertex remains the address for edits, pins and reflection. For
// the extended sculpt profiles sample a small part of its one-ring too.
// Pairwise distances keep left/right support symmetric on an uneven fit.
export function landmarkSupports(db){
  const {markers,native,reliefRow:row,reliefIndex:col}=db
  const result=new Map()
  const rings=new Map(Object.values(markers).map(i=>[i,new Set()]))
  // Marker IDs survive migration, but their local supports follow the
  // current fitted quads. Older profiles share the detail filter's rows.
  const q=db.landmarkQuads
  if(q)for(let i=0;i<q.length;i+=4)for(let j=0;j<4;j++){
    const ring=rings.get(q[i+j])
    if(ring)ring.add(q[i+(j+1)%4]).add(q[i+(j+3)%4])
  }
  function distance(v,u){
    const i=3*v,j=3*u
    return Math.hypot(native[i]-native[j],native[i+1]-native[j+1],native[i+2]-native[j+2])
  }
  for(const [v,neighbors] of rings){
    const ring=[],m=mirrorVertex(db,v)
    let sum=0
    const ids=q?[...neighbors].sort((a,b)=>a-b):col.slice(row[v],row[v+1])
    for(const u of ids){
      const d=distance(v,u)+distance(m,mirrorVertex(db,u))
      if(d>0){ring.push({vertex:u,weight:1/d});sum+=1/d}
    }
    if(!ring.length||!Number.isFinite(sum))throw Error('Invalid facial landmark support')
    for(const sample of ring)sample.weight*=2**-16/sum
    result.set(v,ring)
  }
  return result
}

export function landmarkPosition(target,positions,{vertex,support}){
  const i=3*vertex
  target.fromArray(positions,i)
  if(support)for(const {vertex:v,weight} of support){
    const j=3*v
    target.x+=weight*(positions[j]-positions[i])
    target.y+=weight*(positions[j+1]-positions[i+1])
    target.z+=weight*(positions[j+2]-positions[i+2])
  }
  return target
}

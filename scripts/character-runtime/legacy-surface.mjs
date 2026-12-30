// The separate head and body share the welded chart's polygons. The body
// starts each quad one corner later, numbers its neck independently and
// enumerates split rows on first encounter. Keep just that seam and the
// coordinates that rounded differently in the separate exports.
function check(valid){
  if(!valid)throw Error('Incompatible legacy template correspondence.')
}

export function splitSurface(combined,head,body){
  check(head.count<combined.count&&combined.faces.length===head.faces.length+body.faces.length)
  const seam=[]
  let next=head.count
  for(const [point,welded] of body.ids.entries()){
    if(welded<head.count)seam.push(point,welded)
    else check(welded===next++)
  }
  check(next===combined.count&&body.ids.length===body.count)
  const split={headCount:head.count,headCorners:head.faces.length,seam:Uint32Array.from(seam)}
  for(const part of [head,body]){
    const t=recoverSurface(combined,split,part.slot)
    for(const key of ['vertex','tex','faces']){
      check(part[key].length===t[key].length&&part[key].every((v,i)=>v===t[key][i]))
    }
    check(part.uv.length===t.uv.length&&part.triangleCount===t.triangleCount)
    const indices=[],values=[]
    for(const [i,v] of part.uv.entries())if(!Object.is(v,t.uv[i])){
      check(Math.abs(v-t.uv[i])<=2**-22)
      indices.push(i)
      values.push(v)
    }
    split[part.slot]={indices:Uint32Array.from(indices),values:Float32Array.from(values)}
  }
  return split
}

export function recoverSurface(combined,split,slot){
  const {headCount,headCorners,seam}=split,body=slot==='body'
  check((body||slot==='head')&&headCorners%4===0&&headCorners>0&&headCorners<combined.faces.length)
  let ids,inverse,count=headCount
  if(body){
    count=combined.count-headCount+seam.length/2
    check(Number.isInteger(count)&&count<65536&&combined.count<65536)
    ids=new Uint16Array(count)
    inverse=new Int32Array(combined.count).fill(-1)
    let next=headCount,k=0
    for(let i=0;i<count;i++){
      const collar=seam[k]===i
      const welded=collar?seam[k+1]:next++
      if(collar)k+=2
      check(inverse[welded]===-1)
      ids[i]=welded
      inverse[welded]=i
    }
    check(next===combined.count&&k===seam.length)
  }
  const start=body?headCorners:0,end=body?combined.faces.length:headCorners
  const faces=new Int32Array(end-start),rows=new Map(),points=[],coords=[]
  for(let i=start;i<end;i+=4)for(let j=0;j<4;j++){
    const row=combined.faces[i+(j+Number(body))%4]
    if(!rows.has(row)){
      const welded=combined.vertex[row],point=body?inverse[welded]:welded
      const offset=2*combined.tex[row]
      check(point>=0&&point<count&&offset+1<combined.uv.length)
      rows.set(row,points.length)
      points.push(point)
      coords.push(combined.uv[offset],combined.uv[offset+1])
    }
    faces[i-start+j]=rows.get(row)
  }
  const uv=Float32Array.from(coords),vertex=Uint32Array.from(points)
  const patch=split[slot]
  if(patch){
    check(patch.indices.length===patch.values.length)
    for(const [j,i] of patch.indices.entries()){
      check(i<uv.length&&Math.abs(patch.values[j]-uv[i])<=2**-22)
      uv[i]=patch.values[j]
    }
  }
  return {slot,count,name:slot+'_lod0_mesh',ids,uv,vertex,tex:Uint32Array.from(vertex.keys()),faces,
    triangleCount:faces.length/2}
}

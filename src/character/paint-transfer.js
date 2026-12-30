// A fitted surface can visit quads in a different order and split them
// along either diagonal. Only the four welded vertex IDs identify the
// same painted patch across both layouts. Preserve UV seams per corner.
export function paintChart({faces,vertex,tex,uv},triangles,start,end,tile){
  if(faces.length*3!==triangles.length*2||start%6||end%6||start<0||end>triangles.length||start>=end)
    throw Error('Incompatible texture topology.')
  const key=ids=>ids.sort((a,b)=>a-b).join(',')
  const patches=new Map()
  for(let q=0;q<faces.length;q+=4){
    const id=key([0,1,2,3].map(k=>vertex[faces[q+k]]))
    if(patches.has(id))throw Error('Duplicate texture patch')
    patches.set(id,q)
  }
  const indices=new Uint32Array(end-start)
  const coords=new Float32Array(uv.length)
  for(let i=start;i<end;i+=6){
    const corners=new Set()
    for(let j=i;j<i+6;j++)corners.add(triangles[j])
    const id=key([...corners]),q=patches.get(id)
    if(q===undefined||corners.size!==4)throw Error('Incompatible texture corner '+i)
    patches.delete(id)
    for(let j=i;j<i+6;j++){
      let k=q
      while(k<q+4&&vertex[faces[k]]!==triangles[j])k++
      if(k===q+4)throw Error('Incompatible texture corner '+j)
      const row=tex[faces[k]]
      indices[j-start]=row
      coords[2*row]=uv[2*row]-tile
      coords[2*row+1]=uv[2*row+1]
    }
  }
  return {indices,uv:coords}
}

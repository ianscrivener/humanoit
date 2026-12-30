export function headTriangles(triangles,count){
  const out=[]
  for(let i=0;i<triangles.length;i+=3)
    if(triangles[i]<count&&triangles[i+1]<count&&triangles[i+2]<count)out.push(triangles[i],triangles[i+1],triangles[i+2])
  return Uint32Array.from(out)
}

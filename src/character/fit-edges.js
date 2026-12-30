// A fitted station interpolates three vertices on one triangle. Keep its
// three sides so a diagonal rotation cannot move it off the live surface.
// Curve constraints instead sample along the edges of their ordered paths.
export function fitEdges({vertexCount:n,contours,keypoints,surface,scanSupports}){
  const keep=new Set()
  function edge(a,b){
    if(a!==b)keep.add(Math.min(a,b)*n+Math.max(a,b))
  }
  function triangle(a,b,c){
    edge(a,b)
    edge(b,c)
    edge(c,a)
  }
  for(const {anchors} of contours??[])for(const [a,b,c] of anchors??[])triangle(a,b,c)
  for(const {anchor} of keypoints??[])if(anchor)triangle(...anchor)
  for(const [anchor] of surface??[])if(Array.isArray(anchor))triangle(...anchor)
  for(const points of [scanSupports?.customKeypoints,scanSupports?.customFaceLandmarks])
    for(const {index,anchor} of points??[])if(anchor)triangle(index,anchor[0],anchor[1])
  for(const {indices,loop} of scanSupports?.customFaceCurves??[]){
    for(let i=1;i<indices.length;i++)edge(indices[i-1],indices[i])
    if(loop&&indices.length>1)edge(indices.at(-1),indices[0])
  }
  return keep
}

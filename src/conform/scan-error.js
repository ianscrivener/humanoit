// Independent, unsigned closest-triangle distances. A nearest neighbour
// cannot certify that two corresponding anatomical features are identical.
import {BufferGeometry,BufferAttribute,Vector3} from 'three'
import {MeshBVH,CENTER} from 'three-mesh-bvh'
import {selectSection} from './head-target.js'
const headVertices=24049
function surface({positionsCm,triangles}){
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(positionsCm,3))
  geometry.setIndex(new BufferAttribute(triangles,1))
  return new MeshBVH(geometry,{strategy:CENTER,indirect:true,maxLeafTris:10})
}
function distances(positionsCm,target){
  const body=surface(target),head=target.head&&surface(target.head)
  const first=target.variant==='body'&&!head?headVertices:0
  const n=target.variant==='head'?Math.min(headVertices,positionsCm.length/3):positionsCm.length/3,mm=new Float32Array(positionsCm.length/3)
  const v=new Vector3(),hit={point:new Vector3()}
  let ss=0,worst=first,above5=0
  for(let i=first;i<n;i++){
    const bvh=head&&i<headVertices?head:body
    const match=bvh.closestPointToPoint(v.fromArray(positionsCm,i*3),hit)
    if(!match)throw Error('Could not measure this scan.')
    const d=mm[i]=10*match.distance
    ss+=d*d
    if(d>5)++above5
    if(d>mm[worst])worst=i
  }
  const ordered=mm.slice(first,n).sort()
  return {mm,first,count:n-first,worst,rms:Math.sqrt(ss/(n-first)),p95:ordered[Math.floor(.95*ordered.length)],above5}
}

// A folded arm can sit close to the torso in the scan while leaving the
// scanned arm uncovered. Check the other direction on a bounded sample of
// connected vertices. Sampling is by vertex index, not by surface area.
function sampleScan({positionsCm,triangles}){
  const used=new Uint8Array(positionsCm.length/3)
  let n=0
  for(const i of triangles)if(!used[i]){used[i]=1;n++}
  const count=Math.min(8192,n),points=new Float32Array(count*3)
  const indices=new Uint32Array(count)
  for(let i=0,k=0,j=0;i<used.length;i++){
    if(!used[i])continue
    if(k++!==Math.floor((j+.5)*n/count))continue
    indices[j]=i
    points.set(positionsCm.subarray(i*3,i*3+3),j++*3)
  }
  return {points,indices}
}

export function scanDistance(positionsCm,target,fitTriangles){
  const result=distances(positionsCm,target)
  if((target.variant==='combined'||target.variant==='head')&&fitTriangles){
    const {points,indices}=sampleScan(target)
    // A cropped head must not register against the invisible body below it.
    const triangles=target.variant==='head'?selectSection(fitTriangles,true):fitTriangles
    const q=distances(points,{positionsCm,triangles})
    result.worstScanIndex=indices[q.worst]
    result.reverseGaps={rmsMm:q.rms,p95Mm:q.p95,maxMm:q.mm[q.worst],over5mm:q.above5,samples:q.count}
  }
  return result
}

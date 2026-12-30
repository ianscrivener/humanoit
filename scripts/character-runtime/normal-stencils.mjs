// Only used by the optional state writer. A copied point has no driver
// triangle. For the other points, retain their calibrated local frames.
function compact(vertexCount,ids,w,delta){
  if(!(ids instanceof Uint16Array)||!ids.length||ids.length%3||ids.some(i=>i>=vertexCount)||
     ![w,delta].every(a=>a instanceof Float32Array&&a.length===ids.length&&a.every(Number.isFinite)))
    throw Error('Invalid fitted normal frames')
  const copies=new Uint16Array(ids.length/3),drivers=[],weights=[],offsets=[]
  for(let i=0;i<ids.length;i+=3){
    if(Math.abs(w[i]+w[i+1]+w[i+2]-1)>1e-6||
      [0,1,2].some(j=>w[i+j]<0||w[i+j]>1||ids[i+j]===ids[i+(j+1)%3]))
      throw Error('Invalid fitted normal frame')
    const unit=[0,1,2].find(j=>w[i+j]===1&&w[i+(j+1)%3]===0&&w[i+(j+2)%3]===0)
    if(unit!==undefined&&!delta[i]&&!delta[i+1]&&!delta[i+2]){
      copies[i/3]=1+ids[i+unit]
    }else{
      for(let j=i;j<i+3;j++){
        drivers.push(ids[j])
        weights.push(w[j])
        offsets.push(delta[j])
      }
    }
  }
  return {copies,drivers:Uint16Array.from(drivers),weights:Float32Array.from(weights),offsets:Float32Array.from(offsets)}
}

// The exported levels are closed, oriented surfaces. Walk the incident
// faces once at conversion time and store a cyclic neighbor list per point.
function winding(n,faces){
  if(n>65535||!(faces instanceof Uint16Array)||!faces.length||faces.length%3||faces.some(i=>i>=n))
    throw Error('Invalid normal surface')
  const arcs=Array.from({length:n},()=>new Map())
  for(let i=0;i<faces.length;i+=3)for(let j=0;j<3;j++){
    const a=faces[i+j],b=faces[i+(j+1)%3],c=faces[i+(j+2)%3]
    if(a===b||arcs[a].has(b))throw Error('Inconsistent normal surface winding')
    arcs[a].set(b,c)
  }
  const sizes=new Uint8Array(n),neighbors=new Uint16Array(faces.length)
  let cursor=0
  for(const [i,arc] of arcs.entries()){
    if(arc.size<3||arc.size>255)throw Error('Invalid normal fan')
    sizes[i]=arc.size
    const start=Math.min(...arc.keys())
    let next=start
    for(let j=0;j<sizes[i];j++){
      if(!arc.has(next))throw Error('Open or disconnected normal fan')
      neighbors[cursor++]=next
      const prev=next
      next=arc.get(prev)
      arc.delete(prev)
    }
    if(next!==start)throw Error('Open normal fan')
  }
  return {sizes,neighbors}
}

export function normalStencils({vertexCount},input){
  if(!Number.isInteger(vertexCount)||vertexCount<3||vertexCount>65535||input.version!==1||input.faces?.length!==4)
    throw Error('Expected fitted normal support')
  const levels=[],summary={copies:0,frames:0,rings:0}
  for(let lod=1;lod<=3;lod++){
    const points=compact(vertexCount,input['ids'+lod],input['w'+lod],input['delta'+lod])
    const n=points.copies.length
    levels.push({...points,...winding(n,input.faces[lod])})
    summary.copies+=n-points.drivers.length/3
    summary.frames+=points.drivers.length/3
    summary.rings+=n
  }
  return {record:{version:2,levels},summary}
}

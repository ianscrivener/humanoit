import {readArray} from './arrays.js'
import {fitAnchors,fitScanCurves,fittedStations,scanDistance} from './scan-geometry.js'

// Express body observations in the whole bind and facial observations in
// the smaller head envelope. The same survey works under translation,
// scaling and a different numbering of the surface samples.
export function scanFrame(p,count){
  if(!Number.isInteger(count)||count<1||count*3>p.length)throw Error('Invalid scan frame')
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  for(let i=0;i<3*count;i+=3)for(let d=0;d<3;d++){
    lo[d]=Math.min(lo[d],p[i+d])
    hi[d]=Math.max(hi[d],p[i+d])
  }
  const width=hi.map((v,d)=>v-lo[d])
  if(!width.every(Number.isFinite)||!width.some(x=>x>0))throw Error('Degenerate scan frame')
  function observe(point){
    return lo.map((v,d)=>width[d]?Math.round((point[d]-v)/width[d]*10000)/10000:.5)
  }
  // Bucket the longest axis once. The nearest acceptable sample must be
  // in the same or an adjacent bucket, including the pin's physical inset.
  const axis=width.indexOf(Math.max(...width)),step=Math.max(.000125,width[axis]*.001)
  const first=new Int32Array(Math.floor(width[axis]/step)+1).fill(-1),next=new Int32Array(count)
  const slot=v=>Math.floor((v-lo[axis])/step)
  for(let i=0;i<count;i++){
    const k=slot(p[3*i+axis])
    next[i]=first[k]
    first[k]=i
  }
  function locate(fractions){
    if(!Array.isArray(fractions)||fractions.length!==3||!fractions.every(v=>Number.isFinite(v)&&v>=0&&v<=1))
      throw Error('Invalid scan measurement')
    const point=fractions.map((v,d)=>lo[d]+v*width[d]),bin=slot(point[axis])
    let id=-1,best=step*step,tied=false
    for(let b=Math.max(0,bin-1);b<first.length&&b<=bin+1;b++){
      for(let i=first[b];i!==-1;i=next[i]){
        const k=3*i
        const r=(p[k]-point[0])**2+(p[k+1]-point[1])**2+(p[k+2]-point[2])**2
        if(r<best){id=i;best=r;tied=false}
        else if(r===best)tied=true
      }
    }
    if(tied||id<0)throw Error('Ambiguous or distant scan measurement')
    return id
  }
  return {observe,locate}
}

// Record the two incident sides of each quad at every corner. The worker
// and main thread both have the triangle stream before edge rotations.
// Either diagonal places the four boundary points in slots 0, 1, 4, 5.
function quadRows(t,count){
  if(t.length%6)throw Error('Missing scan quads')
  // Only build a neighbor map when a trace actually visits this corner.
  const first=new Int32Array(count).fill(-1),next=new Int32Array(t.length/6*4)
  const after=new Uint32Array(next.length),before=new Uint32Array(next.length)
  let k=0
  function add(i,j,h){
    next[k]=first[i]
    after[k]=j
    before[k]=h
    first[i]=k++
  }
  for(let i=0;i<t.length;i+=6){
    const a=t[i],b=t[i+1],c=t[i+4],d=t[i+5]
    if(a>=count||b>=count||c>=count||d>=count)continue
    if(!(t[i+2]===c&&t[i+3]===a||t[i+2]===d&&t[i+3]===b))throw Error('Invalid scan quad')
    add(a,b,d)
    add(b,c,a)
    add(c,d,b)
    add(d,a,c)
  }
  return v=>{
    const ring=new Map()
    for(let i=first[v];i!==-1;i=next[i])ring.set(after[i],before[i])
    return ring
  }
}

// A contour follows an edge row. Its heading distinguishes e.g. the two
// arcs between eye corners. At an extraordinary vertex try each non-turning
// exit, stopping at the first one that reaches the measured end.
function trace(around,p,start,finish,heading){
  if(!Array.isArray(heading)||heading.length!==3||!heading.every(Number.isFinite)||
     Math.abs(Math.hypot(...heading)-1)>.02)throw Error('Invalid scan heading')
  const row=around(start)
  let first,score=-Infinity
  for(const v of new Set([...row.keys(),...row.values()])){
    const x=p[3*v]-p[3*start],y=p[3*v+1]-p[3*start+1],z=p[3*v+2]-p[3*start+2]
    const alignment=(x*heading[0]+y*heading[1]+z*heading[2])/Math.hypot(x,y,z)
    if(alignment>score){first=v;score=alignment}
  }
  if(!(score>0))throw Error('Unresolved scan direction')
  const seen=new Set(),queue=[{from:start,to:first}]
  for(const step of queue){
    const {from,to}=step
    if(to===finish){
      const ids=[finish]
      for(let link=step;link;link=link.previous)ids.push(link.from)
      ids.reverse()
      if(new Set(ids).size!==ids.length-Number(start===finish))throw Error('Self-crossing scan contour')
      return ids
    }
    const key=from*(p.length/3)+to
    if(seen.has(key))continue
    seen.add(key)
    const ring=around(to)
    for(const [next,side] of ring){
      if(next===from||side===from||ring.get(from)===next)continue
      queue.push({from:to,to:next,previous:step})
    }
  }
  throw Error('Disconnected scan contour')
}

export function scanLocations(scan,body){
  if(scan?.locations===undefined)return scan
  const {locations,faceVertexCount:count}=scan
  const {originMesh:p,triangles,vertexCount:n}=body
  if(locations?.version!==1||scan.anchorFit!==1||scan.customKeypoints!==undefined||
     scan.customFaceLandmarks!==undefined||scan.customFaceCurves!==undefined||
     !Number.isInteger(count)||count<3||count>n)throw Error('Invalid scan survey')
  const distance=scanDistance(body)
  const whole=scanFrame(p,n),head=scanFrame(p,count)
  function check(list,max){
    if(!Array.isArray(list)||!list.length||list.length>max||
       !list.every(entry=>typeof entry?.name==='string'&&entry.name)||
       new Set(list.map(entry=>entry.name)).size!==list.length)throw Error('Invalid scan feature names')
  }
  function pins(list,frame){
    check(list,frame===head?count:n)
    const points=list.map(({name,label,region,target})=>{
      if(typeof label!=='string'||!label||frame===whole&&!['head','body'].includes(region))
        throw Error('Invalid scan pin')
      const mark={name,label,index:frame.locate(target)}
      if(frame===whole)mark.region=region
      return mark
    })
    return fitAnchors(body,count,points,distance).marks
  }
  const customKeypoints=pins(locations.body,whole),customFaceLandmarks=pins(locations.face,head)
  check(locations.guides,count)
  const around=quadRows(triangles,count)
  const customFaceCurves=locations.guides.map(({name,start,end,heading})=>{
    const a=head.locate(start),b=end===null?a:head.locate(end)
    if(end!==null&&a===b)throw Error('Collapsed scan contour')
    const indices=trace(around,p,a,b,heading)
    return {name,indices,loop:a===b}
  })
  fitScanCurves(body,customFaceCurves,count,distance)
  return {...scan,customKeypoints,customFaceLandmarks,customFaceCurves}
}

// Body measurements use a much smaller inset than matching a scan. Bind
// their tape supports only after the anatomical points have been found.
export function scanMeasurements(shape,scan,body){
  if(scan?.locations===undefined)return shape
  if(shape.landmarkFit!==undefined||shape.measurementFit!==1)throw Error('Conflicting scan tape calibration')
  const points=scan.customKeypoints
  const station=fittedStations(body,new Set(points.map(p=>p.index)))
  return {...shape,landmarkFit:points.map(({index})=>station(index))}
}

// Recover the same welded surface in a fit worker from the verified
// chart and bind. No pose, skinning or identity network needs to run.
export function scanSurface(spec,calibration,layout){
  const {vertexCount:n}=spec.body
  const originMesh=readArray(calibration,spec.geometry.bind)
  const corners=(n-2)*6,rows=(layout.byteLength-4*corners)/12
  if(!Number.isInteger(n)||n<4||originMesh.length!==3*n||!Number.isInteger(rows)||rows<n||rows>corners)
    throw Error('Invalid scan chart dimensions')
  const ids=readArray(layout,['u4',0,corners]),source=readArray(layout,['u4',4*corners,rows])
  const triangles=ids.map(i=>{
    if(i>=rows||source[i]>=n)throw Error('Invalid scan chart corner')
    return source[i]
  })
  return {vertexCount:n,originMesh,triangles}
}

import {toes} from './controls.js'

// Compact the welded skin once in bind space. Keeping the original vertex
// numbers lets the inspector follow posed crossings and the final relief.
export function inspectionSurface(body,side,chart){
  const {anchor,triangles,jointNames,offsets,jointIds}=body
  const sign=side==='left'?1:-1
  const map=new Int32Array(anchor.length/3).fill(-1)
  const vertices=[],faces=[],groups=toes.map(()=>[])
  const include=chart&&new Set(chart),foot=[]
  const digit=jointNames.map(name=>toes.indexOf(name.split('_')[0]))
  for(let i=0;i<map.length;i++){
    const distal=anchor[i*3+1]<=.168
    if(sign*anchor[i*3]<=0||!(include?include.has(i):distal))continue
    const j=map[i]=vertices.length
    vertices.push(i)
    if(distal)foot.push(j)
    const d=digit[jointIds[offsets[i]]]
    if(d>=0)groups[d].push(j)
  }
  for(let i=0;i<triangles.length;i+=3){
    const a=map[triangles[i]],b=map[triangles[i+1]],c=map[triangles[i+2]]
    if(a>=0&&b>=0&&c>=0)faces.push(a,b,c)
  }
  const positions=new Float32Array(vertices.length*3),values=new Float32Array(vertices.length)
  function update(current){
    for(let i=0;i<vertices.length;i++){
      const k=vertices[i]*3
      positions[i*3]=current[k]
      positions[i*3+1]=current[k+1]
      positions[i*3+2]=current[k+2]
    }
  }
  function measure(mode,frame){
    const pressure=frame.footPressure??frame.dynamics?.pressure
    if(mode==='clearance')return toeGaps(positions,groups,values)
    let low=Infinity,peak=0
    for(let j=0;j<vertices.length;j++){
      const y=positions[j*3+1]*1000
      const contact=pressure?.[vertices[j]]??0
      low=Math.min(low,y)
      peak=Math.max(peak,contact)
      values[j]=mode==='pressure'&&pressure?contact:1-y/5
    }
    return {low,peak,pressure:!!pressure}
  }
  return {foot,positions,indices:new Uint32Array(faces),map,values,update,measure}
}

// Sample different rays only. This is a point spacing guide; a surface
// intersection test belongs to the toe contact solver.
function toeGaps(p,groups,values){
  const band=.005
  values.fill(0)
  const gaps=[]
  for(let i=1;i<groups.length;i++){
    let gap=Infinity
    for(const a of groups[i-1])for(const b of groups[i]){
      const x=p[3*a]-p[3*b],y=p[3*a+1]-p[3*b+1],z=p[3*a+2]-p[3*b+2]
      const squared=x*x+y*y+z*z
      gap=Math.min(gap,squared)
      if(squared>=band*band)continue
      const proximity=1-Math.sqrt(squared)/band
      values[a]=Math.max(values[a],proximity)
      values[b]=Math.max(values[b],proximity)
    }
    gaps.push(Math.sqrt(gap)*1000)
  }
  return {gaps}
}

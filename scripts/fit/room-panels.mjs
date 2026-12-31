// All lengths, including UVs, are in millimetres. Repeat the first column
// at the seam to preserve a continuous texture over the rest of the panel.
import {Vector3} from 'three'

function spans(section,level,count,bridge){
  const {origin,front,across}=section.frame(level)
  const project=(p,v)=>(p[0]-origin[0])*v[0]+(p[1]-origin[1])*v[1]+(p[2]-origin[2])*v[2]
  const points=section.at(level,2*count).map(p=>[project(p,front),project(p,across)])
  const lines=points.map((p,i)=>[p,points[(i+1)%points.length]])
  if(bridge){
    // Span the hollow between the foremost point on either half. The
    // ordinary skin segments still constrain the cut along this chord.
    const peak=side=>points.reduce((best,p)=>p[1]*side>=0&&(!best||p[0]>best[0])?p:best,null)
    const a=peak(-1),b=peak(1)
    if(!a||!b)throw Error('Missing front panel support at '+level+' mm.')
    if(a!==b)lines.push([a,b])
  }
  return {lines,origin,front,across}
}

// In ray coordinates, intersect the positive X axis with each section
// segment expanded by the requested ease. Test both parallel edges and
// the round ends. Taking the outermost hit bridges any deeper undercut.
function radius(lines,c,s,ease){
  let r=0
  for(const [[u,v],[a,b]] of lines){
    const x=c*u+s*v,y=c*v-s*u,dx=c*(a-u)+s*(b-v),dy=c*(b-v)-s*(a-u)
    if(Math.abs(y)<=ease)r=Math.max(r,x+Math.sqrt(ease*ease-y*y))
    if(!dy)continue
    const k=ease/Math.hypot(dx,dy)
    for(const sign of [-1,1]){
      const t=-(y+sign*dx*k)/dy
      if(t>=0&&t<=1)r=Math.max(r,x+t*dx-sign*dy*k)
    }
  }
  if(!(r>0))throw Error('No radial support. Inspect the section and its origin.')
  return r
}

function course(section,level,count,ease,bridge,seam){
  const {lines,origin,front,across}=spans(section,level,count,bridge)
  return Array.from({length:count},(_,i)=>{
    const angle=seam+2*Math.PI*i/count,c=Math.cos(angle),s=Math.sin(angle)
    const r=radius(lines,c,s,ease)
    return new Vector3(...origin).addScaledVector(new Vector3(...front),r*c)
      .addScaledVector(new Vector3(...across),r*s)
  })
}

// Same winding on the torso and both arms. front × across points in the
// direction of increasing level, so the faces point away from the wearer.
function panel(region,rings){
  const positions=[],indices=[],uv=[],n=rings[0].length
  for(const [j,ring] of rings.entries()){
    let u=0
    for(let i=0;i<=n;i++){
      const p=ring[i%n],index=positions.length/3,prev=index-n-1
      if(i)u+=p.distanceTo(ring[i-1])
      positions.push(p.x,p.y,p.z)
      uv.push(u,j?uv[prev*2+1]+p.distanceTo(rings[j-1][i%n]):0)
      if(j&&i)indices.push(prev-1,prev,index,index,index-1,prev-1)
    }
  }
  return {region,positions,uv,indices}
}

function bandRows(bands,start,end){
  if(!Array.isArray(bands)||bands.length>2)throw Error('Use one band per edge.')
  return bands.map(({edge,width,lift,region})=>{
    if(!['start','end'].includes(edge)||!Number.isFinite(width)||width<=0||width>=end-start||
      !Number.isFinite(lift)||lift<=0||bands.filter(b=>b.edge===edge).length!==1)
      throw Error('Choose distinct edges and positive band widths and lifts within the panel.')
    const from=edge==='start'?start:end-width,to=edge==='start'?start+width:end
    return {from,to,region,lift,turn:Math.min(width/3,lift)}
  })
}

// Seat both lips on the finished cut. Each intermediate row uses the
// actual sleeve or body curve, including its bridge and any local ease.
function binding({from,to,region,lift,turn},levels,rings){
  const first=levels.indexOf(from),last=levels.indexOf(to)
  return panel(region,rings.slice(first,last+1).map((ring,k)=>{
    const j=k+first
    if(j===first||j===last)return ring
    const height=lift*Math.min(1,(levels[j]-from)/turn,(to-levels[j])/turn)
    const n=ring.length
    return ring.map((p,i)=>{
      const around=ring[(i+1)%n].clone().sub(ring[(i+n-1)%n])
      const along=rings[j+1][i].clone().sub(rings[j-1][i])
      return p.clone().addScaledVector(around.cross(along).normalize(),height)
    })
  }))
}

export function fittedPanel(section,{support,region,rows,count=48,bridge=false,bands=[]}){
  // UV seam at the back or under the arm. Arm axes point in opposite directions.
  const seam=support==='arm_l'?Math.PI/2:support==='arm_r'?-Math.PI/2:Math.PI
  if(!section)throw Error('Wearer section unavailable. Inspect the packet before cutting.')
  if(!Number.isInteger(count)||count<12||count>128||typeof bridge!=='boolean')
    throw Error('Use 12–128 columns and a boolean bridge.')
  if(!Array.isArray(rows)||rows.length<2||rows.length>128||rows.some((r,i)=>
    !Array.isArray(r)||r.length!==2||!r.every(Number.isFinite)||r[1]<0||r[1]>100||
    r[0]<section.min||r[0]>section.max||i&&r[0]<=rows[i-1][0]))
    throw Error('Use increasing [level, ease] pairs inside '+section.min+'…'+section.max+' mm, with 0–100 mm ease.')
  const start=rows[0][0],end=rows.at(-1)[0],trim=bandRows(bands,start,end)
  if(trim.length===2&&Math.max(...trim.map(t=>t.from))<=Math.min(...trim.map(t=>t.to)))
    throw Error('Edge bands overlap.')
  const samples=rows.map(r=>r[0])
  for(const {from,to,turn} of trim)samples.push(from,from+turn,to-turn,to)
  // Reject a hole, including when a control sits beside a failed station.
  const missing=section.missing?.find(level=>level>=start&&level<=end)
  if(missing!==undefined)throw Error('Missing section at '+missing+' mm. Inspect the cut before bridging it.')
  for(const level of section.levels)if(level>start&&level<end&&samples.every(x=>Math.abs(level-x)>.1))
    samples.push(level)
  const levels=[...new Set(samples)].sort((a,b)=>a-b)
  if(levels.length*(count+1)>40000||levels.some((v,i)=>i&&v-levels[i-1]<.01))
    throw Error('Reduce the panel resolution or separate nearby ease controls and band edges.')
  const rings=levels.map(level=>{
    let i=1
    while(level>rows[i][0])i++
    const [a,x]=rows[i-1],[b,y]=rows[i]
    return course(section,level,count,x+(y-x)*(level-a)/(b-a),bridge,seam)
  })
  return [panel(region,rings),...trim.map(t=>binding(t,levels,rings))]
}

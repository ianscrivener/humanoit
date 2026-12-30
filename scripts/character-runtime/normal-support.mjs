// Conversion only. The optional face-state export interpolates each coarse
// point on a full-resolution triangle, then adds a local-frame displacement.
// Keep the public slots, exact pins and triangle frames used by older files.
const step=2**-24

function frame(p,a,b,c){
  const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
  const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2]
  const length=Math.hypot(x,y,z),area=Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u)
  if(!(length>1e-10&&area>1e-12))throw Error('Collapsed normal support triangle')
  const edges=[Math.hypot(x-u,y-v,z-w),Math.hypot(u,v,w),length]
  // The incenter weights are proportional to opposite edge lengths.
  // A skinny triangle also benefits from slightly stronger offset damping.
  const quality=2*Math.sqrt(3)*area/edges.reduce((s,d)=>s+d*d,0)
  return {edges,length,along:(x*u+y*v+z*w)/length,across:area/length,damping:step*(2-quality)}
}

function rebalance(weights,k,edges){
  const row=Array.from(weights.subarray(k,k+3))
  // The old barycentric solve can put a point just outside a triangle
  // by half a Float32 step. Bring those values inside the support too.
  if(row.some(w=>!(w>=-step&&w<=1))||Math.abs(row[0]+row[1]+row[2]-1)>4*step)
    throw Error('Invalid normal support weights')
  const free=[0,1,2].filter(i=>row[i]!==0&&row[i]!==1)
  if(!free.length)return
  const perimeter=free.reduce((s,i)=>s+edges[i],0)
  // Move one step per free lane, with one lane balancing the others.
  // Choose the valid direction closest to the projected incenter.
  let best=Infinity,fit
  for(const lead of free)for(const direction of [-1,1]){
    const next=row.slice()
    let error=0
    for(const i of free){
      next[i]=Math.fround(row[i]+step*direction*(i===lead?free.length-1:-1))
      if(!(next[i]>0&&next[i]<1)||next[i]===row[i]){error=Infinity;break}
      error+=(next[i]-edges[i]/perimeter)**2
    }
    if(error<best){best=error;fit=next}
  }
  if(!fit)throw Error('Unresolved normal support weights')
  weights.set(fit,k)
}

export function fitNormalSupport({vertexCount,base},input){
  if(input.version!==undefined||input.faces?.length!==4||
    !Number.isInteger(vertexCount)||vertexCount<3||base.length!==vertexCount*3||!base.every(Number.isFinite))
    throw Error('Invalid normal support surface')
  const record={...input,version:1}
  const summary={points:0,weights:0,offsets:0,peakWeight:0,peakOffset:0}
  for(let lod=1;lod<=3;lod++){
    const ids=input['ids'+lod],w=input['w'+lod],delta=input['delta'+lod],faces=input.faces[lod]
    if(!ids?.length||ids.length%3||!faces?.length||faces.length%3||
      !(w instanceof Float32Array)||!(delta instanceof Float32Array)||
      ids.length!==w.length||ids.length!==delta.length||!delta.every(Number.isFinite)||
      ids.some(i=>!Number.isInteger(i)||i<0||i>=vertexCount)||
      faces.some(i=>!Number.isInteger(i)||i<0||3*i>=ids.length))throw Error('Invalid normal support layout')
    const weights=record['w'+lod]=w.slice(),offsets=record['delta'+lod]=delta.slice()
    for(let k=0;k<ids.length;k+=3){
      const f=frame(base,3*ids[k],3*ids[k+1],3*ids[k+2])
      rebalance(weights,k,f.edges)
      // Counter the anchor's movement in the tangent and bitangent of
      // the fitted bind. A zero offset explicitly pins that axis.
      const dv=weights[k+1]-w[k+1],ds=weights[k+2]-w[k+2]
      const shift=[dv*f.length+ds*f.along,ds*f.across,0]
      for(let i=k;i<k+3;i++){
        if(weights[i]!==w[i])summary.weights++
        summary.peakWeight=Math.max(summary.peakWeight,Math.abs(weights[i]-w[i]))
        const d=delta[i]
        if(!d||Math.abs(d)===1)continue
        let value=Math.fround((d-shift[i-k])*(1-f.damping))
        if(value===d||!value)value=Math.fround(d*(1-f.damping))
        if(!Number.isFinite(value)||!value||value===d)throw Error('Unresolved normal support offset')
        offsets[i]=value
        summary.offsets++
        summary.peakOffset=Math.max(summary.peakOffset,Math.abs(value-d))
      }
      summary.points++
    }
  }
  return {record,summary}
}

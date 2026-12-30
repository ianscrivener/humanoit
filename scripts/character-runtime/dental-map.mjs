// Offline correspondence for local sculpts on older project attachments.
// The browser only loads these weights while reading a legacy edit. Preserve
// the neutral difference separately so a zero edit stays zero on the new mesh.
export function dentalMap(head,slots,attachments,uv){
  const width=6,ids=new Uint16Array(width*slots.length),weights=new Float32Array(ids.length)
  const correction=new Float32Array(3*slots.length),source=head.attachments
  const distances=new Float64Array(width)
  const arch=(uv,id)=>uv[2*id+1]>.801
  for(const [i,id] of slots.entries()){
    const base=width*i,upper=arch(uv,id)
    distances.fill(Infinity)
    for(const j of slots){
      if(arch(head.toothUV,j)!==upper)continue
      let d=0
      for(let k=0;k<3;k++)d+=(attachments[3*id+k]-source[3*j+k])**2
      if(d>=distances[width-1])continue
      let n=width-1
      while(n&&d<distances[n-1]){
        distances[n]=distances[n-1]
        ids[base+n]=ids[base+n-1]
        n--
      }
      distances[n]=d
      ids[base+n]=j
    }
    if(!Number.isFinite(distances[width-1]))throw Error('Incomplete dental correspondence')
    // Inverse squared distance, softened over a quarter millimetre.
    let sum=0
    for(let k=0;k<width;k++)sum+=weights[base+k]=1/(distances[k]+.025**2)
    for(let k=0;k<width;k++)weights[base+k]/=sum
    for(let k=0;k<3;k++){
      let x=attachments[3*id+k]
      for(let j=base;j<base+width;j++)x-=weights[j]*source[3*ids[j]+k]
      correction[3*i+k]=x
    }
  }
  return {slots:Uint16Array.from(slots),width,ids,weights,correction}
}

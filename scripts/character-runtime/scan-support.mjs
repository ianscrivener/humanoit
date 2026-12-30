import {decodeScanPasses,scanSlot,scanRole} from '../../src/conform/custom/regions.js'

// Fit the transitions of the optional scan passes against the local mesh.
// Lock the hard exclusions, pins and pass order. The hand/foot detail pass
// and its inverse share one field so they cannot drift apart.
export function fitScanPasses({vertexCount:n,originMesh:p,triangles},names,input){
  if(!Number.isSafeInteger(n)||n<1||p.length!==3*n||!p.every(Number.isFinite)||
     !triangles.length||triangles.length%3||triangles.some(v=>!Number.isInteger(v)||v<0||v>=n))
    throw Error('Invalid scan support surface')
  const digits=scanSlot(names,'digits'),inverse=scanSlot(names,'withoutDigits')
  if(digits<0||inverse<0||new Set(names.map(scanRole)).size!==names.length||input.version!==undefined)
    throw Error('Expected original scan passes')
  const masks=decodeScanPasses(input,n,names)
  const neighbors=Array.from({length:n},()=>new Set())
  for(let i=0;i<triangles.length;i+=3){
    for(let k=0;k<3;k++){
      const v=triangles[i+k],u=triangles[i+(k+1)%3]
      neighbors[v].add(u)
      neighbors[u].add(v)
    }
  }
  const fields=new Float32Array(n*(names.length-1))
  for(let j=0,r=0;j<names.length;j++){
    if(j===inverse)continue
    for(let v=0;v<n;v++){
      const w=masks[n*j+v]
      if(j===digits&&Math.fround(1-w)!==masks[inverse*n+v])throw Error('Inconsistent inverse scan pass')
      if(w===0||w===1){fields[r++]=w;continue}
      let sum=0,weight=0
      for(const u of neighbors[v]){
        const d=Math.hypot(p[3*v]-p[3*u],p[3*v+1]-p[3*u+1],p[3*v+2]-p[3*u+2])
        if(d>0){sum+=masks[n*j+u]/d;weight+=1/d}
      }
      if(!weight)throw Error('Missing scan support')
      const mean=sum/weight
      const direction=mean===w?(w>.5?-1:1):Math.sign(mean-w)
      const step=Math.min((1+Math.abs(mean-w))*2**-24,.25*Math.min(w,1-w))
      fields[r++]=w+direction*step
    }
  }
  const record={version:1,fields}
  const updated=decodeScanPasses(record,n,names)
  let count=0,peak=0
  for(const [i,x] of updated.entries()){
    const old=masks[i]
    if(old===0||old===1){
      if(x!==old)throw Error('Changed hard scan constraint')
    }else{
      if(x===old||x===0||x===1)throw Error('Unresolved scan transition')
      count++
    }
    peak=Math.max(peak,Math.abs(x-old))
  }
  return {record,summary:{count,peak}}
}

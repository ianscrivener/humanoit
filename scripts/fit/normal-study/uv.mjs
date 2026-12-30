// Match figure.syncMapped and overrides.applyMaps. The fragment shader
// packs Face and Body side by side. Return tile-local U and native V up.
// PNG coordinates use vFile = 1 - v. Tangents use the original V here.
export function faceTile(body){
  const {indices:index,baseIndex:weld,triangles}=body
  const source=body.tileUV??body.uv
  if(!index?.length||index.length%3||index.length!==triangles?.length||
    !weld?.length||source?.length!==weld.length*2)throw Error('Missing split UV chart or welded triangles.')
  const uv=Float32Array.from(source,(v,i)=>body.tileUV&&i%2===0?2*v:v)
  const face=new Uint8Array(index.length/3)
  for(let k=0;k<index.length;k++){
    const id=index[k]
    if(weld[id]!==triangles[k])throw Error('UV chart has different triangle correspondence.')
    const u=uv[2*id],v=uv[2*id+1]
    if(!Number.isFinite(u)||!Number.isFinite(v))throw Error('Invalid UV coordinate.')
    const f=Math.floor(k/3)
    if(k%3===0)face[f]=1
    if(u<0||u>=1||v<0||v>1)face[f]=0
  }
  return {uv,index,weld,face,chart:body.nativeOnly?'petite-v1':'original'}
}

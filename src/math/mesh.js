// All runtime geometry uses right-handed, Y-up coordinates and faces +Z.
export function normals(positions, triangles, out=new Float32Array(positions.length)) {
  out.fill(0)
  accumulate(positions,triangles,out)
  for(let i=0;i<out.length;i+=3)normalize(out,i)
  return out
}

// Offsets are the unique XYZ starts of *all* corners in triangles.
// Scratch outside the patch is neither read nor cleared.
export function patchNormals(positions,triangles,offsets,out) {
  for(let j=0;j<offsets.length;j++){
    const i=offsets[j]
    out[i]=out[i+1]=out[i+2]=0
  }
  accumulate(positions,triangles,out)
  for(let j=0;j<offsets.length;j++)normalize(out,offsets[j])
  return out
}

function accumulate(positions,triangles,out) {
  for (let k=0;k<triangles.length;k+=3) {
    const i=3*triangles[k], j=3*triangles[k+1], l=3*triangles[k+2]
    const ax=positions[j]-positions[i], ay=positions[j+1]-positions[i+1], az=positions[j+2]-positions[i+2]
    const bx=positions[l]-positions[i], by=positions[l+1]-positions[i+1], bz=positions[l+2]-positions[i+2]
    const x=ay*bz-az*by, y=az*bx-ax*bz, z=ax*by-ay*bx
    out[i]+=x; out[i+1]+=y; out[i+2]+=z
    out[j]+=x; out[j+1]+=y; out[j+2]+=z
    out[l]+=x; out[l+1]+=y; out[l+2]+=z
  }
}
function normalize(out,i) {
  const x=out[i], y=out[i+1], z=out[i+2]
  const inv=1/(Math.sqrt(x*x+y*y+z*z)||1)
  out[i]*=inv; out[i+1]*=inv; out[i+2]*=inv
}
export function expand(src, map, out=new Float32Array(map.length*3)) {
  for(let i=0,j=0;i<map.length;i++,j+=3){
    const k=3*map[i]
    out[j]=src[k];out[j+1]=src[k+1];out[j+2]=src[k+2]
  }
  return out
}
export function extent(pos,axis=1) {
  let lo=Infinity,hi=-Infinity
  for(let i=axis;i<pos.length;i+=3) {
    if(pos[i]<lo)lo=pos[i]
    if(pos[i]>hi)hi=pos[i]
  }
  return [lo,hi]
}
export function topology(n,triangles){
  // Two neighbors per incident face, kept in winding order.
  const offsets=new Uint32Array(n+1)
  for (let k=0;k<triangles.length;k++) offsets[triangles[k]+1]+=2
  for (let i=1;i<=n;i++) offsets[i]+=offsets[i-1]
  const neighbors=new Uint32Array(offsets[n]),cursor=offsets.slice()
  for(let i=0;i<triangles.length;i+=3) {
    const a=triangles[i],b=triangles[i+1],c=triangles[i+2]
    neighbors[cursor[a]++]=b;neighbors[cursor[a]++]=c
    neighbors[cursor[b]++]=c;neighbors[cursor[b]++]=a
    neighbors[cursor[c]++]=a;neighbors[cursor[c]++]=b
  }
  return {offsets,neighbors}
}
export function applySkin4(data) {
  const {jointIds,weights,offsets,baseIndex}=data
  const skinIndices=new Uint16Array(4*baseIndex.length),skinWeights=new Float32Array(skinIndices.length)
  for(let i=0;i<baseIndex.length;i++){
    const v=baseIndex[i],start=offsets[v],end=Math.min(start+4,offsets[v+1])
    let sum=0
    for(let q=start;q<end;q++)sum+=weights[q]
    for(let q=start;q<end;q++){
      const k=i*4+(q-start)
      skinIndices[k]=jointIds[q];skinWeights[k]=weights[q]/sum
    }
  }
  return {skinIndices,skinWeights}
}
export const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v))
export function smooth(a,b,x) {
  const u=clamp((x-a)/(b-a),0,1)
  return u*u*(3-2*u)
}

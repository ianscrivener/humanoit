// Sparse partition of unity, one row per joint or point. Region numbers
// refer to the solver layer order. Leading regions split the remainder,
// so a point in just one region needs no stored weight. A tie must remain
// exact because the sculpt tool can select every region sharing first place.
export function sculptPatches(face,read,pointCount){
  const {patches,sculptBlend:blend}=face
  if(blend===undefined)return patches.map(({id,modes,points,gain})=>
    ({id,modes,ids:read(points),weights:read(gain)}))
  if(![1,2].includes(blend?.version)||!patches.length||patches.length>31||!Number.isSafeInteger(pointCount)||pointCount<1)
    throw Error('Invalid sculpt partition')
  const leads=read(blend.leads),others=read(blend.others),shares=read(blend.shares)
  if(!(leads instanceof Uint32Array)||!(others instanceof Uint32Array)||!(shares instanceof Float32Array)||
     leads.length!==pointCount||others.length!==pointCount)throw Error('Invalid sculpt rows')
  const regions=patches.map(({id,modes,points,gain})=>{
    if(points!==undefined||gain!==undefined)throw Error('Conflicting sculpt tables')
    return {id,modes,ids:[],weights:[]}
  })
  function append(i,v,w){
    regions[i].ids.push(v*3)
    regions[i].weights.push(w)
  }
  let cursor=0
  for(let v=0;v<pointCount;v++){
    const a=leads[v],b=others[v]
    if(!a||a&b||(a|b)>>>regions.length)throw Error('Invalid sculpt membership')
    let sum=0,highest=0,ties=0
    for(let bits=b;bits;bits&=bits-1){
      const w=shares[cursor++]
      if(!(w>0&&w<1))throw Error('Invalid sculpt share')
      sum+=w
      highest=Math.max(highest,w)
      append(31-Math.clz32(bits&-bits),v,w)
    }
    for(let bits=a;bits;bits&=bits-1)ties++
    const leading=Math.fround((1-sum)/ties)
    if(!(leading>highest))throw Error('Invalid leading sculpt share')
    for(let bits=a;bits;bits&=bits-1)append(31-Math.clz32(bits&-bits),v,leading)
  }
  if(cursor!==shares.length)throw Error('Unexpected trailing sculpt shares')
  return regions.map(({id,modes,ids,weights},i)=>{
    const patch={id,modes,ids:Uint32Array.from(ids),weights:Float32Array.from(weights)}
    if(blend.version===1)return patch
    // The falloff at a new border row also carries the local detail of a
    // neighbouring sample. Store the donor row plus one, reserving zero for
    // original editable rows, which keep their fixed order in face archives.
    const pairs=read(patches[i].border)
    if(!(pairs instanceof Uint32Array)||!pairs.length||pairs.length%2||pairs.length>=2*ids.length)
      throw Error('Invalid sculpt border')
    const border=patch.border=new Uint32Array(ids.length)
    for(let k=0;k<pairs.length;k+=2){
      const row=pairs[k],donor=pairs[k+1]
      if(!(weights[row]>0&&weights[row]<1e-6)||donor>=ids.length||(k&&row<=pairs[k-2]))
        throw Error('Invalid sculpt border sample')
      border[row]=donor+1
    }
    for(let k=1;k<pairs.length;k+=2)if(border[pairs[k]])throw Error('Invalid sculpt border donor')
    return patch
  })
}

// Gizmo positions and saved rotations use the centre of the control
// samples. Feathering extends their effect without moving this pivot.
// The full fitting path historically accumulates in single precision.
export function sculptOrigin({ids,border},mean,fitting=false){
  const count=border?border.reduce((n,v)=>n+Number(!v),0):ids.length
  const origin=fitting?new Float32Array(3):[0,0,0]
  for(let i=0;i<ids.length;i++){
    if(border?.[i])continue
    const v=fitting?3*ids[i]:ids[i]
    for(let c=0;c<3;c++)origin[c]+=fitting?mean[v+c]:mean[v+c]/count
  }
  if(fitting)for(let k=0;k<3;k++)origin[k]/=count
  return origin
}

import {controlFrame} from './body-tree.js'
// A cubic transition depends on sagittal symmetry, height, depth and
// relative motion. Vanish at both endpoints so other regions are unaffected.
export function neckFeatures(base,id,w){
  const x=[2*w-1,(base[id*3]/7)**2,(base[id*3+1]-156)/8,base[id*3+2]/8]
  const out=[w*(1-w)]
  for(let i=0;i<4;i++){
    const a=out[0]*x[i]
    out.push(a)
    for(let j=i;j<4;j++){
      const b=a*x[j]
      out.push(b)
      for(let k=j;k<4;k++)out.push(b*x[k])
    }
  }
  return out
}

// Split each vertex's deformation energy across its shape controls. Keep
// left/right channels separate until the editor applies the symmetry toggle.
export function characterRegions(body){
  const {rawNames,shapeCount,vertexCount,basisOffsets,basisIds,basis,jointBasis,base}=body
  const table={},rows=[],indices=new Map()
  const channel=rawNames.map((id,i)=>{
    const name=id.replace(/^local_(joint_)?/,'').replace(/_\d+$/,'')
      .replace(/^upperarm_/,'bicep_').replace(/^lowerarm_/,'forearm_')
    if(!indices.has(name)){
      indices.set(name,rows.length)
      const row={shape:[],skeleton:[],joints:[],landmark:-1}
      table[name]=row
      rows.push(row)
    }
    const index=indices.get(name)
    rows[index][i<shapeCount?'shape':'skeleton'].push(i)
    return index
  })
  const count=rawNames.length-shapeCount
  const sets=rows.map(()=>({ids:[],weights:[],center:[0,0,0],mass:0}))
  const energy=new Float64Array(rows.length)
  const head=indices.get('head'),neck=indices.get('neck_01')
  for(let v=0;v<vertexCount;v++){
    energy.fill(0)
    for(let j=basisOffsets[v];j<basisOffsets[v+1];j++){
      const id=basisIds[j],k=3*j
      if(id<shapeCount)energy[channel[id]]+=basis[k]**2+basis[k+1]**2+basis[k+2]**2
    }
    let total=0
    for(let r=0;r<rows.length;r++)total+=energy[r]=Math.sqrt(energy[r])
    if(!total)continue
    if(body.neckResponse&&energy[head]&&energy[neck]){
      const sum=energy[head]+energy[neck]
      const w=energy[head]/sum
      const correction=neckFeatures(base,v,w).reduce((a,x,i)=>a+x*body.neckResponse[i],0)
      energy[head]=sum*Math.min(1,Math.max(0,w+correction))
      energy[neck]=sum-energy[head]
    }
    for(let r=0;r<rows.length;r++){
      if(!energy[r])continue
      const set=sets[r],weight=energy[r]/total
      set.ids.push(v)
      set.weights.push(weight)
      set.mass+=weight
      for(let k=0;k<3;k++)set.center[k]+=weight*base[3*v+k]
    }
  }
  // World-space motion carries the parent's entire chain. Classify changes
  // in bone length and direction, excluding motion inherited from the parent.
  const parents=body.parents
  for(let j=0;j<body.jointNames.length;j++){
    energy.fill(0)
    const parent=parents?controlFrame(body,j):-1
    for(let i=0;i<count;i++){
      for(let k=0;k<3;k++){
        const inherited=parent<0?0:jointBasis[(3*parent+k)*count+i]
        energy[channel[shapeCount+i]]+=(jointBasis[(3*j+k)*count+i]-inherited)**2
      }
    }
    const peak=Math.max(...energy)
    const root=/^(upperarm|thigh)_correctiveRoot_([lr])$/.exec(body.jointNames[j])
    if(root){
      const key=(root[1]==="upperarm"?"bicep":"thigh")+"_"+root[2]
      if(table[key]){table[key].joints.push(j);continue}
    }
    if(peak>1e-10||j===0&&table.pelvis){
      const owner=j===0&&table.pelvis?table.pelvis:rows[energy.indexOf(peak)]
      owner.joints.push(j)
    }
  }
  const n=sets.reduce((n,set)=>n+set.ids.length,0)
  const ids=new Uint32Array(n),weights=new Float32Array(n)
  let offset=0
  for(const [index,row] of rows.entries()){
    const set=sets[index]
    row.offset=offset
    row.count=set.ids.length
    ids.set(set.ids,offset)
    weights.set(set.weights,offset)
    offset+=row.count
    const name=rawNames[row.shape[0]]?.replace(/^local_/,'').replace(/_\d+$/,'')
    if(name==='head')continue
    // Locate a marker by its proportion of the region's weighted spread.
    // Normalized coordinates remain meaningful when the vertex order changes.
    const target=body.markerLocations?.[index]
    const center=set.center.map(v=>v/set.mass)
    if(target){
      for(let k=0;k<3;k++){
        let variance=0
        for(let i=0;i<set.ids.length;i++)variance+=set.weights[i]*(base[3*set.ids[i]+k]-center[k])**2
        center[k]+=target[k]*Math.sqrt(variance/set.mass)
      }
    }
    let best=Infinity
    for(const [i,v] of set.ids.entries()){
      let d=0
      for(let k=0;k<3;k++)d+=(base[v*3+k]-center[k])**2
      if(!target)d/=set.weights[i]
      if(d<best){row.landmark=v;best=d}
    }
  }
  return {table,ids,weights,keys:Object.keys(table)}
}

// Private conversion. Integrate each calibrated root over the surrounding lid
// surface and fit the fold of each card cell before dropping the triangle list.
import {lashLayout} from '../../src/character/lash-layout.js'
import {lashSurface} from '../../src/character/lash-surface.js'

const feather=2**-15
const distance=(p,i,j)=>Math.hypot(p[3*i]-p[3*j],p[3*i+1]-p[3*j+1],p[3*i+2]-p[3*j+2])

// Add a one-ring taper on the fitted surface. Only follow actual mesh edges,
// so a nearby point across the eye opening cannot leak into the stencil.
function supports({roots,rootOffsets,rootWeights},native,triangles,n){
  const ring=new Map(roots.map(v=>[v,new Set()]))
  if(!triangles?.length||triangles.length%3||native.length<3*n||
     rootOffsets[0]!==0||rootOffsets.at(-1)!==roots.length||rootWeights.length!==roots.length||
     !roots.every(x=>Number.isInteger(x)&&x>=0&&x<n)||
     !rootWeights.every(w=>Number.isFinite(w)&&w>0))throw Error('Invalid lash surface inputs')
  for(let i=0;i<triangles.length;i+=3)for(let k=0;k<3;k++){
    const a=triangles[i+k],b=triangles[i+(k+1)%3]
    if(a>=n||b>=n||a===b)continue
    ring.get(a)?.add(b)
    ring.get(b)?.add(a)
  }
  const ids=[],offsets=[0],weights=[]
  for(let i=1;i<rootOffsets.length;i++){
    const start=rootOffsets[i-1],end=rootOffsets[i]
    if(!Number.isInteger(end)||start>=end||end>roots.length)throw Error('Invalid lash driver span')
    const prior=new Map(),taper=new Map()
    let mass=0,total=0
    for(let j=start;j<end;j++){
      prior.set(roots[j],rootWeights[j])
      mass+=rootWeights[j]
    }
    if(prior.size!==end-start||Math.abs(mass-1)>1e-6)throw Error('Invalid lash driver row')
    for(const [id,w] of prior)for(const next of ring.get(id)){
      if(prior.has(next))continue
      const length=distance(native,id,next)
      if(!length)continue
      const conductance=w/length
      taper.set(next,(taper.get(next)??0)+conductance)
      total+=conductance
    }
    if(!(total>0&&Number.isFinite(total)))throw Error('Missing lash boundary')
    for(const [id,w] of prior){ids.push(id);weights.push(w*(1-feather)/mass)}
    for(const [id,w] of taper){ids.push(id);weights.push(w*feather/total)}
    offsets.push(ids.length)
  }
  return {roots:ids,rootOffsets:offsets,rootWeights:weights}
}

function fitCells({cardfaces:faces,carduv:uv},p,{strips,stripCounts}){
  const triangles=new Set()
  const n=p.length/3
  function key(a,b,c){
    if(b<a&&b<c)return (b*n+c)*n+a
    if(c<a&&c<b)return (c*n+a)*n+b
    return (a*n+b)*n+c
  }
  for(let i=0;i<faces.length;i+=3)triangles.add(key(faces[i],faces[i+1],faces[i+2]))
  const cardQuads=[],cardBend=[]
  let cursor=0
  for(const count of stripCounts){
    const rows=Array.from({length:count},()=>[strips[cursor++],strips[cursor++]])
    if(uv[2*rows[0][0]+1]===uv[2*rows[1][0]+1])[rows[0],rows[1]]=[rows[1],rows[0]]
    for(let i=1;i<count;i++){
      const [a,d]=rows[i-1],[b,c]=rows[i]
      const ac=triangles.has(key(a,b,c))&&triangles.has(key(a,c,d))
      const bd=triangles.has(key(a,b,d))&&triangles.has(key(b,c,d))
      if(ac===bd)throw Error('Invalid oriented lash patch')
      cardQuads.push(a,b,c,d)
      // Fit a four-point interior sample. Regularize towards the bilinear
      // center most strongly on broad patches, preserving the sharp folds.
      const width=distance(p,a,d)+distance(p,b,c)
      const height=distance(p,a,b)+distance(p,d,c)
      if(!(width+height>0))throw Error('Collapsed lash patch')
      cardBend.push((ac?1:-1)*(1-feather*(1+width/(width+height))))
    }
  }
  return {cardQuads,cardBend}
}

// Use the average arc of both guide edges for longitudinal spacing. Ease
// each open end in by a fraction of a texel according to its local span.
// Interior rows retain the paint rectangle and tucked roots share the
// exposed station, so fitting never opens a seam or repaints the atlas.
function fitUV({carduv},p,{strips,stripCounts}){
  const uv=Float32Array.from(carduv),limit=2**-23
  let cursor=0
  for(const count of stripCounts){
    const rows=Array.from({length:count},()=>[strips[cursor++],strips[cursor++]])
    const [l,r]=rows[0],top=uv[2*l+1],bottom=uv[2*rows.at(-1)[0]+1]
    const fold=Number(uv[2*rows[1][0]+1]===top)
    if(count<=fold+2)continue
    const arc=new Float64Array(count)
    for(let i=fold+1;i<count;i++){
      const [a,b]=rows[i], [c,d]=rows[i===fold+1?0:i-1]
      arc[i]=arc[i-1]+distance(p,a,c)+distance(p,b,d)
    }
    const span=arc.at(-1),width=uv[2*r]-uv[2*l]
    if(!(span>0&&width>0&&top>bottom))throw Error('Invalid lash arc')
    for(let j=0;j<count;j++){
      if(j<=fold||j===count-1){
        const reach=j<=fold?arc[fold+1]:span-arc[count-2]
        const inset=Math.min(width/8,limit*(.5+reach/span))
        uv[2*rows[j][0]]+=inset
        uv[2*rows[j][1]]-=inset
      }else{
        const target=top+(bottom-top)*arc[j]/span
        for(const id of rows[j]){
          const i=2*id+1
          uv[i]+=Math.max(-limit,Math.min(limit,(target-uv[i])/8192))
        }
      }
    }
  }
  return Array.from(uv)
}

export function installLashAttachment({assets,body,head}){
  const spec=JSON.parse(assets.get('model.json'))
  const {portrait}=spec,{layout,assetLashes}=portrait
  if(layout.lashSurface!==1||layout.cardQuads||layout.cardBend||!portrait.rootWeights)
    throw Error('Expected fitted lash surface')
  const before=lashLayout(layout,assetLashes)
  if(portrait.rootOffsets.length!==before.stripCounts.length+1)throw Error('Invalid lash root count')
  const previous=portrait.roots.length
  Object.assign(portrait,supports(portrait,head.native,body.triangles,head.mask.length))
  Object.assign(layout,fitCells(layout,assetLashes,before))
  layout.carduv=fitUV(layout,assetLashes,before)
  delete layout.cardfaces
  layout.lashSurface=2
  const after=lashLayout(layout,assetLashes)
  for(const [key,values] of Object.entries(before))
    if(values.length!==after[key].length||values.some((v,i)=>v!==after[key][i]))
      throw Error('Changed lash guide order')
  const atlas=lashSurface(layout,after)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {cards:after.stripCounts.length,drivers:portrait.roots.length,added:portrait.roots.length-previous,
    cells:layout.cardBend.length,triangles:atlas.faces.length/3}
}

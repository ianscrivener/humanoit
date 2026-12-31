import {N,stride,hasLockIds} from './curves.js'
import {fiberKey} from './trim.js'

// Editable motion and source files keep their 24 knots. A static detailed
// Alembic curve has every knot plus each rendered Hermite chord midpoint.
export const detailedRenderStations=2*N-1
const fail=what=>{throw Error('Invalid groom export '+what+'.')}
const finite=values=>{for(const v of values)if(!Number.isFinite(v))return false;return true}
const same=(a,b)=>a?.length===b?.length&&a?.every((v,i)=>v===b[i])

function sourceIdentity(base,styled,fibers,asset){
  const count=styled.out.length/stride,render=fibers.ids.length
  if(!Number.isInteger(count)||count<1||!base||base.src?.length!==styled.out.length||
     !(fibers.ids instanceof Uint16Array)||!render||fibers.out.length!==render*stride||
     !finite(styled.out)||!finite(fibers.out))fail('curve count or coordinates')
  if(fibers.widths&&(!(fibers.widths instanceof Uint8Array)||fibers.widths.length!==render*N))fail('width stations')
  if(fibers.times&&(!(fibers.times instanceof Float32Array)||fibers.times.length!==render*N||
     fibers.times.some(t=>!Number.isFinite(t)||t<0||t>N-1)))fail('guide motion stations')
  const imported=!!base.fibers,sourceCount=imported?base.fibers.length/stride:render
  if(imported&&(!Number.isInteger(sourceCount)||!sourceCount||!(base.links instanceof Uint16Array)||base.links.length!==sourceCount||base.links.some(id=>id>=count)))fail('source guide links')
  const locked=hasLockIds(base,count,sourceCount)
  const follicles=base.follicleIds
  if(base.strandOnly&&(!(follicles instanceof Uint32Array)||follicles.length!==sourceCount))fail('source follicles')
  if(follicles&&(!(follicles instanceof Uint32Array)||follicles.length!==sourceCount))fail('source follicles')
  // Fitting and scissors may alter positions, never the authored mapping.
  if(base.cut==='custom'&&(!asset||!imported||asset.src?.length!==base.src.length||
      !!base.strandOnly!==!!asset.strandOnly||!same(base.links,asset.links)||
      ((follicles||asset.follicleIds)&&!same(follicles,asset.follicleIds))||
      (locked&&(!same(base.guideLockId,asset.guideLockId)||!same(base.renderLockId,asset.renderLockId)))||
      (!locked&&(asset.guideLockId!==undefined||asset.renderLockId!==undefined))))fail('authored identity changed')
  const guideIds=Int32Array.from({length:count},(_,i)=>i),renderGuideIds=new Int32Array(render),renderSourceIds=new Uint32Array(render)
  const renderFollicleIds=follicles&&new Uint32Array(render),renderLocks=new Int32Array(render)
  const guideLocks=locked?base.guideLockId.slice():new Int32Array(count)
  for(let i=0;i<render;i++){
    const g=fibers.ids[i],key=fiberKey(base,render,i)
    const expected=imported?base.links[key]:base.cut==='cascade'?Math.floor(i*count/render):i%count
    if(g>=count||!Number.isSafeInteger(key)||key<0||key>0xffffffff||
       (imported&&key>=sourceCount)||expected!==g)fail('follower guide identity')
    renderGuideIds[i]=g;renderSourceIds[i]=key
    if(follicles)renderFollicleIds[i]=follicles[key]
    if(locked)renderLocks[i]=base.renderLockId[key]
  }
  return {guideIds,renderGuideIds,renderSourceIds,renderFollicleIds,guideLocks,renderLocks,locked}
}

// Same rest-curve equation as strand-detail.js: linear chord plus Hermite
// offset using the neighboring unit tangents rescaled to each chord. No
// change to original knots, style edits, topology, or guide animation.
export function midpoint(out,a,b,prev,next,dest,k){
  const dx=out[b]-out[a],dy=out[b+1]-out[a+1],dz=out[b+2]-out[a+2]
  const d=Math.hypot(dx,dy,dz)
  // abcData rotates portrait (x,y,z) to (x,-z,y). Rotate the shader's
  // epsilon too so a folded curve has the same fallback tangent.
  const lx=out[b]-out[prev]+1e-9,ly=out[b+1]-out[prev+1]-1e-9,lz=out[b+2]-out[prev+2]+1e-9
  const rx=out[next]-out[a]+1e-9,ry=out[next+1]-out[a+1]-1e-9,rz=out[next+2]-out[a+2]+1e-9
  const l=d/(Math.hypot(lx,ly,lz)||1),r=d/(Math.hypot(rx,ry,rz)||1)
  // At t=.5, m/n are averaged and multiplied by .25; d cancels.
  dest[k]=.5*(out[a]+out[b])+.125*(l*lx-r*rx)
  dest[k+1]=.5*(out[a+1]+out[b+1])+.125*(l*ly-r*ry)
  dest[k+2]=.5*(out[a+2]+out[b+2])+.125*(l*lz-r*rz)
}

export function expandDetailedRender(data){
  const m=data.renderCount,src=data.renderPositions,radius=data.renderRadius,color=data.renderColor
  if(src.length!==m*stride||radius.length!==m*N||color.length!==m*N*4)fail('render knot payload')
  const points=m*detailedRenderStations,p=new Float32Array(points*3),w=new Float32Array(points),c=new Float32Array(points*4)
  const offsets=new Int32Array(m+1)
  for(let i=0;i<m;i++){
    offsets[i+1]=(i+1)*detailedRenderStations
    for(let j=0;j<N;j++){
      const s=i*N+j,a=3*s,d=i*detailedRenderStations+2*j,k=3*d
      p.set(src.subarray(a,a+3),k);w[d]=radius[s];c.set(color.subarray(4*s,4*s+4),4*d)
      if(j===N-1)continue
      midpoint(src,a,a+3,j?a-3:a,j===N-2?a+3:a+6,p,k+3)
      w[d+1]=.5*(radius[s]+radius[s+1])
      for(let h=0;h<4;h++)c[4*(d+1)+h]=.5*(color[4*s+h]+color[4*(s+1)+h])
    }
  }
  Object.assign(data,{renderPositions:p,renderRadius:w,renderColor:c,renderOffsets:offsets,renderPointCount:points})
}

export function attachEditorGroomIdentity(data,base,styled,fibers,asset,detailed){
  const ids=sourceIdentity(base,styled,fibers,asset)
  data.guideLockId=ids.guideLocks;data.renderLockId=ids.renderLocks
  data.identity={guideIds:ids.guideIds,renderGuideIds:ids.renderGuideIds,renderSourceIds:ids.renderSourceIds,
    renderFollicleIds:ids.renderFollicleIds,locked:ids.locked,guideStations:N,renderStations:detailed?detailedRenderStations:N}
  if(detailed)expandDetailedRender(data)
  validateEditorGroomIdentity(data,base,styled,fibers,asset,detailed)
  return data
}

export function validateEditorGroomIdentity(data,base,styled,fibers,asset,detailed){
  const expected=sourceIdentity(base,styled,fibers,asset),i=data.identity
  if(!i||i.locked!==expected.locked||!same(i.guideIds,expected.guideIds)||!same(i.renderGuideIds,expected.renderGuideIds)||
     !same(i.renderSourceIds,expected.renderSourceIds)||
     (expected.renderFollicleIds?!same(i.renderFollicleIds,expected.renderFollicleIds):i.renderFollicleIds!==undefined)||
     !same(data.guideLockId,expected.guideLocks)||!same(data.renderLockId,expected.renderLocks))fail('identity does not match fitted source')
  const renderStations=detailed?detailedRenderStations:N
  for(const [key,n,stations] of [['guide',expected.guideIds.length,N],['render',expected.renderSourceIds.length,renderStations]]){
    const offsets=data[key+'Offsets']
    if(data[key+'Count']!==n||data[key+'PointCount']!==n*stations||data[key+'Positions']?.length!==n*stations*3||
       !(offsets instanceof Int32Array)||offsets.length!==n+1||offsets.some((v,j)=>v!==j*stations)||i[key+'Stations']!==stations)fail(key+' exported stations')
  }
  return true
}

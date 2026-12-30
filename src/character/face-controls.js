// Work in the fitted bind before applying any saved expressions, presets or
// user edits. Pairing the surface first gives a symmetric reference even
// where the sampled head has small left/right differences. The actual edit
// still uses the unmodified point and its own local support on each side.
export function controlRegions({native,patches,jointNames},symmetry,selected){
  const n=symmetry?.size,first=jointNames.length
  if(!Number.isSafeInteger(n)||n<3||native.length<3*n||typeof symmetry.vertex!=='function')throw Error('Missing face control surface')
  // Regions overlap. Visit each reflected pair once, with a scratch
  // cache local to this fit. Nothing is persisted in the profile.
  const regions=new Map(),mates=new Int32Array(n).fill(-1)
  for(const {id,ids,weights,border} of patches){
    if(selected&&!selected.has(id))continue
    // A patch may also move bones, teeth and eyes. Only the skin contributes
    // to the location and scale of the anatomical reference frame.
    const samples=[],center=[0,0,0],spread=[0,0,0]
    let mass=0
    for(let i=0;i<ids.length;i++){
      const v=ids[i]-first
      if(v<0||v>=n||border?.[i])continue
      const m=mates[v]<0?symmetry.vertex(v):mates[v],w=weights[i]
      if(!Number.isInteger(m)||m<0||m>=n||!(w>0&&Number.isFinite(w)))throw Error('Invalid face control sample')
      mates[v]=m;mates[m]=v
      const p=[(native[3*v]-native[3*m])/2,
        (native[3*v+1]+native[3*m+1])/2,(native[3*v+2]+native[3*m+2])/2]
      samples.push({v,m,w,p})
      for(let k=0;k<3;k++)center[k]+=w*p[k]
      mass+=w
    }
    if(!samples.length)continue
    for(let k=0;k<3;k++)center[k]/=mass
    for(const {w,p} of samples)for(let k=0;k<3;k++)spread[k]+=w*(p[k]-center[k])**2
    for(let k=0;k<3;k++){
      spread[k]=Math.sqrt(spread[k]/mass)
      if(!Number.isFinite(spread[k]))throw Error('Invalid face control region')
    }
    const region={midline:[],paired:[]}
    for(const s of samples){
      if(s.m!==s.v&&s.p[0]<=0)continue
      for(let k=0;k<3;k++)s.p[k]=spread[k]?(s.p[k]-center[k])/spread[k]:0
      region[s.m===s.v?'midline':'paired'].push(s)
    }
    regions.set(id,region)
  }
  return regions
}

export const views=new Map([['front',[0,1]],['profile',[2,1]],['top',[0,2]]])

// Two proportions on a region's front, profile or top view define a target.
// An ambiguous projection must never choose a winner based on vertex order.
export function projectControl(samples,view,at){
  const [a,b]=views.get(view)
  let best=Infinity,next=Infinity,match
  for(const sample of samples){
    const d=(sample.p[a]-at[0])**2+(sample.p[b]-at[1])**2
    if(d<best){next=best;best=d;match=sample}
    else if(d<next)next=d
  }
  return {match,best,next}
}

const gauges=['eye_corner_inner_l','eye_corner_inner_r','eye_corner_outer_l','eye_corner_outer_r',
  'mouth_corner_l','mouth_corner_r','lip_upper_outer_m','lip_lower_outer_m'].map(k=>'pt_'+k)

export function resolveFaceControls(head,card){
  const {faceControls:f,symmetry}=card
  if(f?.version!==1||!Number.isInteger(f.landmarkCount)||f.landmarkCount<1||f.landmarkCount>512||
    !Array.isArray(f.targets)||f.targets.length>f.landmarkCount+gauges.length+head.patches.length||
    !f.limits||['markers','handles','gauges'].some(k=>Object.hasOwn(card,k)))
    throw Error('Invalid face control profile')
  const selected=new Set(f.targets.map(t=>t?.region))
  const regions=controlRegions(head,symmetry,selected),bindings=new Map()
  for(const target of f.targets){
    const {names,region,view,at}=target??{}
    if(!Array.isArray(names)||![1,2].includes(names.length)||!regions.has(region)||!views.has(view)||
       !Array.isArray(at)||at.length!==2||!at.every(Number.isFinite))
      throw Error('Invalid face control target')
    const samples=regions.get(region)[names.length===1?'midline':'paired']
    const {match,best,next}=projectControl(samples,view,at)
    // The coarsest fitted grid has spacing 1/8. Its maximum rounding
    // error is sqrt(2)/16. Require a second-best distance at least twice
    // as large to keep folded lips and eyelids unambiguous.
    if(!match||best>2/16**2||next<=4*best)throw Error('Ambiguous face control target')
    for(const [i,name] of names.entries()){
      if(typeof name!=='string'||bindings.has(name))throw Error('Duplicate face control')
      bindings.set(name,i?match.m:match.v)
    }
  }
  const points={},markers={}
  function take(name){
    if(!bindings.has(name))throw Error('Missing face control '+name)
    const v=bindings.get(name)
    bindings.delete(name)
    return v
  }
  for(const id of gauges)points[id]=take(id)
  const names=Array.from(bindings.keys()).filter(k=>/^landmark_\w+$/.test(k)).sort()
  for(const id of names)markers[id]=take(id)
  if(names.length!==f.landmarkCount||new Set(Object.values(markers)).size!==names.length)
    throw Error('Invalid landmark placements')
  for(const {id} of head.patches){
    if(id==='neck')continue
    const bounds=f.limits[id]
    if(!bounds||!['min','max','minRotation','maxRotation'].every(k=>Array.isArray(bounds[k])&&
      bounds[k].length===3&&bounds[k].every(Number.isFinite))||
      ![bounds.minScale,bounds.maxScale].every(Number.isFinite))throw Error('Invalid face handle limits')
    markers['gizmo_'+id]=take('gizmo_'+id)
  }
  if(bindings.size)throw Error('Unknown face control')
  return {points,markers,limits:f.limits}
}

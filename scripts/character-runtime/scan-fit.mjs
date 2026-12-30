// Calibrate automatic scan schedules against the fitted bind. The editor's
// manual overrides and imported project settings are intentionally separate.
const distanceAndSmoothing=new Set(['icpTol','regGlobal','regLocal','regProportions','regPose',
  'lmDamping','modelRegularization','patchSmoothness','laplacian','strain','bending','vertexReg','seamLaplacian'])
const fidelity=new Set(['icp','normalCompat','keypoint','joint2D','landmark2D','vertexWeight'])

// Ratios of RMS edge spacing in centimetres. Compare corresponding edges,
// including the transition between the two meshes for neck smoothing.
export function scanResolution({triangles:t,vertexCount:n,originMesh:p,base:q,regionNames,masks},headCount){
  if(!Number.isInteger(headCount)||headCount<1||headCount>=n||!t?.length||t.length%3||
     p.length!==3*n||q.length!==3*n)throw Error('Invalid scan surface')
  const digits=['hand','foot'].map(k=>regionNames?.indexOf(k)??-1).filter(i=>i>=0)
  const groups={face:[0,0],body:[0,0],neck:[0,0],handsFeet:[0,0],combined:[0,0]}
  const weight=v=>digits.reduce((a,r)=>a+masks[r*n+v],0)
  const length2=(a,i,j)=>(a[i]-a[j])**2+(a[i+1]-a[j+1])**2+(a[i+2]-a[j+2])**2
  for(let e=0;e<t.length;e++){
    const i=t[e],j=t[e%3===2?e-2:e+1]
    if(!Number.isInteger(i)||i<0||i>=n||i===j)throw Error('Invalid scan edge')
    const x=10000*length2(p,3*i,3*j),y=length2(q,3*i,3*j)
    if(!Number.isFinite(x+y))throw Error('Invalid scan spacing')
    const local=(i<headCount)!==(j<headCount)?groups.neck:i<headCount?groups.face:groups.body
    local[0]+=x;local[1]+=y
    groups.combined[0]+=x;groups.combined[1]+=y
    if(local===groups.body){
      const w=weight(i)+weight(j)
      groups.handsFeet[0]+=w*x;groups.handsFeet[1]+=w*y
    }
  }
  if(!digits.length)groups.handsFeet=groups.body
  return Object.fromEntries(Object.entries(groups).map(([name,[x,y]])=>[name,Math.sqrt(x/y)]))
}

export function installScanFit({assets,body}){
  const spec=JSON.parse(assets.get('model.json')),{scan}=spec
  if(!scan?.pipelines||scan.scheduleFit!==undefined)throw Error('Expected uncalibrated scan schedules')
  const ratios=scanResolution(body,spec.body.headCount)
  const f=new Float32Array(1),bits=new Uint32Array(f.buffer)
  let settings=0,seams=0,changed=0,peakRelative=0
  for(const [pipeline,tasks] of Object.entries(scan.pipelines))for(const stage of tasks){
    if(stage.kind===2)continue
    const seam=stage.kind===3
    const local=seam?'neck':stage.kind===1||pipeline==='head'?'face':
      stage.name==='finger_foot'?'handsFeet':pipeline==='body'?'body':'combined'
    const ratio=ratios[local],p=seam?stage:stage.settings
    if(!p||!Number.isFinite(ratio)||ratio<=0)throw Error('Missing scan schedule support')
    const direction=Math.sign(ratio-1)
    // Coarser sampling warrants a wider capture radius, a little more
    // regularization and less pull toward any single correspondence.
    // Cap the adjustment at one Float32 step in the worker's units.
    for(const [key,value] of Object.entries(p)){
      const term=key.replace(/End$/,'')
      const sign=distanceAndSmoothing.has(term)?1:fidelity.has(term)?-1:0
      if(!sign||value===0||value===1||!direction)continue
      f[0]=value
      if(!Number.isFinite(f[0])||!(f[0]>0))throw Error('Invalid scan schedule coefficient')
      const before=f[0]
      bits[0]+=sign*direction
      if(!(f[0]>0)||!Number.isFinite(f[0])||f[0]===1||
         term==='seamLaplacian'&&f[0]>2||term==='normalCompat'&&f[0]>1)continue
      p[key]=f[0]
      peakRelative=Math.max(peakRelative,Math.abs(f[0]-before)/before)
      changed++
    }
    if(seam)seams++
    else settings++
  }
  scan.scheduleFit=1
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {settings,seams,changed,peakRelative}
}

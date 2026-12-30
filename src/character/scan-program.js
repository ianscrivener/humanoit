// Distances are centimetres. The capture range follows the size of the
// fitted character first and the local surface resolution near convergence.
const fields=['wholeSurface','bodySurface','handsAndFeet','digits','withoutDigits','bodyWithoutDigits']
export function scanProgram(scan){
  if(scan?.program===undefined)return scan
  const {version,height,face,digits,body}=scan.program
  if(version!==1||!(height>0&&height<1000)||!Number.isFinite(height)||
     ![face,digits,body].every(x=>Number.isFinite(x)&&x>0&&x<height)||
     scan.pipelines!==undefined||scan.maskNames!==undefined)
    throw Error('Invalid fitted scan program')
  const field=name=>fields.indexOf(name)
  // Budget one iteration per halving of the capture radius.
  const step=(a,b)=>Math.max(1,Math.min(12,Math.ceil(Math.log2(a/b))))
  const broad=height/9,local=Math.max(height/32,4*body)
  const alignment=step(broad,body)
  const detail=step(local,face)
  function solve(name,active,area,settings,lockScale=false){
    const group=scan.controlGroups?.[active]
    if(!Array.isArray(group)||!group.length||!group.every(i=>Number.isInteger(i)&&i>=0&&i<580)||
      new Set(group).size!==group.length)throw Error('Invalid scan control group')
    return {kind:0,name,active,mask:field(area),settings,lockScale}
  }
  function trunk(cut){
    const area=cut?'bodyWithoutDigits':'withoutDigits'
    const place=solve('Align proportions',cut?'trunk':'frame',area,{
      iterations:alignment,poseChain:2,icp:48,icpEnd:96,icpCurve:1,
      icpTol:broad,icpTolEnd:local,icpTolCurve:3,normalCompat:.42,normalCompatEnd:.72,normalCompatCurve:1,
      keypoint:3,keypointEnd:1,keypointCurve:1,regGlobal:.8,regLocal:1,regProportions:1,
      regPose:2.4,regPoseEnd:1.2,regPoseCurve:1,landmark2D:.6,landmark2DEnd:.2,landmark2DCurve:1
    })
    // Keep some posture stiffness so a tangential slip along an arm
    // cannot trade a small scan residual for a large joint rotation.
    const fit=solve('Fit shape',cut?'bodyOnly':'full',area,{
      iterations:alignment+detail,poseChain:2,icp:96,icpEnd:128,icpCurve:1,
      icpTol:local*2,icpTolEnd:local,icpTolCurve:1,normalCompat:.7,normalCompatEnd:.84,normalCompatCurve:1,
      keypoint:1,regGlobal:.65,regLocal:1,regProportions:.95,regPose:1.25,regPoseEnd:.9,regPoseCurve:2,
      landmark2D:.36,landmark2DEnd:.06,landmark2DCurve:1
    })
    const ends=solve('Fit hands and feet','extremities','handsAndFeet',{
      iterations:detail+2,poseChain:1,icp:52,icpEnd:92,icpCurve:1,icpTol:local,icpTolEnd:9*digits,icpTolCurve:1,
      normalCompat:.58,normalCompatEnd:.82,normalCompatCurve:1,keypoint:1.5,
      regGlobal:1,regLocal:.9,regProportions:.9,regPose:1.1,regPoseEnd:.6,regPoseCurve:1
    },true)
    return [place,fit,ends]
  }
  const skull=()=>solve('Place head','head','wholeSurface',{
    iterations:detail+1,poseChain:1,icp:64,icpTol:local,icpTolEnd:10*face,icpTolCurve:1,
    normalCompat:.59,normalCompatEnd:.8,normalCompatCurve:1,keypoint:2,regGlobal:.9,regLocal:1,regProportions:1,
    regPose:1.5,landmark2D:.45
  })
  const portrait=isolated=>({kind:1,name:'Face',mask:-1,settings:{
    iterations:detail+(isolated?5:2),icp:32,icpEnd:48,icpCurve:1,icpTol:local,icpTolEnd:10*face,icpTolCurve:1,
    normalCompat:.64,normalCompatEnd:.83,normalCompatCurve:1,keypoint:8,modelRegularization:12,
    modelRegularizationEnd:6,modelRegularizationCurve:1,patchSmoothness:1.25,lmDamping:.015,landmark2D:.24
  }})
  const seam=()=>({kind:3,name:'Blend neck',mask:-1,seamIterations:4,seamLaplacian:1.2,
    seamRings:Math.min(30,Math.ceil(2*local/body))})
  const surface=(cut,isolated=false)=>({kind:4,name:'Fit surface',mask:field(cut?'bodySurface':'wholeSurface'),settings:{
    iterations:detail+1,vertexWeight:.72,keypoint:.45,laplacian:.68,strain:.18,vertexReg:.004,
    icpTol:isolated?12*face:local,bending:0,landmark2D:.08
  }})
  // A face solution displaces the neck before surface refinement.
  // A cropped body has no head observations, so extend its final detail.
  const pipelines={
    combined:[...trunk(false),portrait(false),seam(),surface(false)],
    body:[...trunk(true),surface(true),seam()],
    head_body:[...trunk(false),portrait(true),seam(),surface(false)],
    head:[skull(),portrait(true),surface(false,true),seam()]
  }
  return {...scan,pipelines,maskNames:fields.slice()}
}

// A coherent triangle fan has a long summed normal compared to its total
// area. Reduce dense pulls near sharp folds with opposing surface normals.
function confidence({base:p,triangles:t,vertexCount:n}){
  if(p?.length!==3*n||!t?.length||t.length%3||t.some(i=>!Number.isInteger(i)||i<0||i>=n))
    throw Error('Invalid scan triangle surface')
  const fan=new Float64Array(4*n)
  for(let i=0;i<t.length;i+=3){
    const a=3*t[i],b=3*t[i+1],c=3*t[i+2]
    const u=p[b]-p[a],v=p[b+1]-p[a+1],w=p[b+2]-p[a+2]
    const d=p[c]-p[a],e=p[c+1]-p[a+1],f=p[c+2]-p[a+2]
    const x=v*f-w*e,y=w*d-u*f,z=u*e-v*d,length=Math.hypot(x,y,z)
    for(let j=i;j<i+3;j++){
      const k=4*t[j]
      fan[k]+=x;fan[k+1]+=y;fan[k+2]+=z;fan[k+3]+=length
    }
  }
  return Float32Array.from({length:n},(_,i)=>{
    const k=4*i,area=fan[k+3]
    if(!(area>0&&Number.isFinite(area)))throw Error('Missing scan surface support')
    const ratio=Math.hypot(fan[k],fan[k+1],fan[k+2])/area
    return Math.min(1,ratio/.92)**2
  })
}

// Skin weights distinguish fingertips from the palm and toes from the
// ankle. Blend with the measured extent of the local shape controls.
// Every call creates a new transferable buffer for one fit worker.
export function buildScanPasses(body,headCount,names){
  const {vertexCount:n,regions,offsets,jointIds,weights,jointNames}=body
  if(!Number.isInteger(headCount)||headCount<3||headCount>=n||
     regions?.hand?.length!==n||regions.foot?.length!==n||!jointNames?.length||
     offsets?.length!==n+1||offsets[0]!==0||offsets[n]!==jointIds?.length||
     jointIds.length!==weights?.length||!Array.isArray(names)||names.length!==fields.length||
     !fields.every(key=>names.includes(key)))throw Error('Invalid scan weights or fields')
  const slots=Object.fromEntries(names.map((key,i)=>[key,i*n]))
  const skin=jointNames.map(name=>/^(index|middle|ring|pinky|thumb|\w+toe|ball)_/.test(name)
    ?2:/^(hand|foot|wrist|ankle)_/.test(name)?1:0)
  const quality=confidence(body),data=new Float32Array(n*fields.length)
  for(let i=0;i<n;i++){
    let total=0,end=0,fine=0
    for(let j=offsets[i];j<offsets[i+1];j++){
      const v=weights[j],group=skin[jointIds[j]]
      if(group===undefined||!(v>=0&&v<=1))throw Error('Invalid scan joint influence')
      total+=v
      if(group)end+=v
      if(group===2)fine+=v
    }
    if(!(total>0))throw Error('Unbound scan point')
    const support=i<headCount?0:quality[i]
    const anatomical=Math.min(1,regions.hand[i]+regions.foot[i])
    const fingers=i<headCount?0:fine/total
    data[slots.wholeSurface+i]=quality[i]
    data[slots.bodySurface+i]=support
    data[slots.handsAndFeet+i]=support*(anatomical+end/total)*.5
    data[slots.digits+i]=fingers
    data[slots.withoutDigits+i]=1-fingers
    data[slots.bodyWithoutDigits+i]=support*(1-fingers)
  }
  if(!data.every(x=>x>=0&&x<=1))throw Error('Invalid scan field')
  return new Uint8Array(data.buffer)
}

// Choose a representative near the centre of each balanced spatial cell.
// Partition only measured points. Cropped templates and partial body scans
// cannot select absent targets, even when the source omits a neck region.
export function sampleTemplate({vertexCount:n,base:p},known){
  if(!(known instanceof Uint8Array)||known.length!==n||p?.length!==n*3||
     !p.every(Number.isFinite))throw Error('Invalid sample surface')
  const ids=[]
  for(let i=0;i<n;i++)if(known[i])ids.push(i)
  if(ids.length<3)throw Error('Too few measured template points')
  if(ids.length<64)return known.slice()
  const selected=new Uint8Array(n)
  function partition(points,leaves){
    if(leaves===1){
      let x=0,y=0,z=0
      for(const i of points){x+=p[i*3];y+=p[i*3+1];z+=p[i*3+2]}
      x/=points.length;y/=points.length;z/=points.length
      let best=Infinity,center
      for(const i of points){
        const error=(p[i*3]-x)**2+(p[i*3+1]-y)**2+(p[i*3+2]-z)**2
        if(error<best){center=i;best=error}
      }
      selected[center]=1
      return
    }
    let axis=0,span=0
    for(let k=0;k<3;k++){
      let low=Infinity,high=-Infinity
      for(const i of points){
        const v=p[i*3+k]
        low=Math.min(low,v);high=Math.max(high,v)
      }
      if(high-low>span){span=high-low;axis=k}
    }
    points.sort((a,b)=>p[3*a+axis]-p[3*b+axis]||a-b)
    const left=leaves>>1,split=Math.round(points.length*left/leaves)
    partition(points.slice(0,split),left)
    partition(points.slice(split),leaves-left)
  }
  partition(ids,Math.ceil(ids.length/10))
  return selected
}

import {sliders,adjusted,protectedPoints,displaced,motionGuard} from '../../precision/solve/parameters.js'
import {folded} from '../../precision/solve/step.js'
import {pinned,fitBounds} from '../fit-targets.js'
import {momentumPoseControls} from '../models.js'

export function faceControls(ctx,state,model,views,scope){
  const rig=ctx.body.head
  const front=views.some(v=>v.angle==='Front'),profile=views.some(v=>v.angle!=='Front')
  const start=model.head.anchor.slice(),pins=protectedPoints(rig,state.head)
  const safe=motionGuard(rig,ctx.body,state.head,true)
  // Only include fields with visible anchors. Dental, pivot, expression
  // and groom channels stay untouched by a two-dimensional likeness fit.
  const extra=new Set([
    'upperWidth','taper','jawSlope','jawSet','columellaTilt','browPeakY','browInnerY','browOuterY',
    'lidUpper','lidLower','innerCanthus','outerCanthus','canthalSpan',
    'jawFlare','chinFloor','mentalPad','upperLipSpan','upperEversion'
  ])
  if(views.some(v=>v.outline)&&['face','shape'].includes(scope)){
    if(views.some(v=>v.angle==='Front'&&v.outline?.samples.some(s=>s.observed))){
      for(const key of ['templeCurve','hollow','cheekLift','malarShelf'])extra.add(key)
    }
    for(const key of ['angleSpan','jawBorder','masseter','chinSquare','preJaw','lowerPad','cheekPeak',
      'boneSpan','boneRamus','boneAngle','boneChinHeight','jowlPad','mandibleBow','chinPoint','chinRise','chinBaseArc','gonialAngle','ramusHeight'])extra.add(key)
    if(profile)for(const key of ['maxillaDepth','midfaceLength','mandibleDepth','jawPitch','underJaw',
      'boneBody','boneChinDepth','mandibleAdvance','submentalPad','submentalCurve','chinTilt','chinPad','chinFold','throatSet','neckJunction','ramusLean',
      'glabellaDepth','foreheadPlane','dorsum','supratip','tipRound','tipLift','tipBase','noseBase',
      'nasalDrop','septum','philtrumSlope','upperRoll','lowerRoll'])extra.add(key)
  }
  const params=sliders(state.head).filter(p=>{
    if(scope==='eyes'&&p.region!=='Eyes'||scope==='mouth'&&p.region!=='Mouth')return false
    if(!front&&/width|span|space|eyeTilt|taper/i.test(p.key))return false
    if(!profile&&/Depth|Projection|jawSet|bridge/.test(p.key))return false
    return p.shape||extra.has(p.key)
  }).map(p=>({...p,lo:Math.max(-55,p.lo),hi:Math.min(55,p.hi)}))
  return {params,probe:5,penalty:.004,iterations:5,quantum:1,
    change:x=>({...state,head:adjusted(state.head,params,x)}),
    valid:(s,m)=>!pins.some(i=>displaced(start,m.head.anchor,i))&&
      !folded(ctx.body.triangles,start,m.head.anchor)&&safe(s.head)}
}

function bounded(value,min,max,unit,limit){
  return {lo:Math.max(-limit,(min-value)/unit),hi:Math.min(limit,(max-value)/unit),
    value:d=>Math.min(max,Math.max(min,+(value+d*unit).toFixed(2)))}
}

export function bodyControls(ctx,state,model,views){
  const marks=new Set(views.flatMap(v=>v.marks.map(m=>m.key)))
  const regions=views.flatMap(v=>v.spans.map(s=>s.region))
  const measures=new Set()
  const has=k=>marks.has(k)||marks.has(k+1)
  if(marks.has(11)&&marks.has(12))measures.add('shoulders')
  if(has(13)&&has(11))measures.add('upperArmLength').add('armLength')
  if(has(15)&&has(13))measures.add('lowerArmLength').add('armLength')
  if(has(23)&&has(27))measures.add('legLength')
  if(has(11)&&has(23))measures.add('torsoLength')
  if(has(25)&&has(23))measures.add('thighLength')
  for(const region of regions){
    if(region.startsWith('torso')){
      const t=Number(region.slice(5))
      if(t<.36)measures.add('chest')
      else if(t<.5)measures.add('depth')
      else if(t<.71)measures.add('waist')
      else if(t<.9)measures.add('seat')
      else measures.add('hips')
    }else if(region.startsWith('arm'))measures.add('upperArms')
    else if(region.startsWith('forearm'))measures.add('forearms')
    else if(region.startsWith('thigh'))measures.add('thighs')
    else if(region.startsWith('calf'))measures.add('calves')
  }
  const params=[],ranges=ctx.bounds??{}
  let quantum=1
  for(const c of ctx.body.controls){
    const {id,metric,pinnable}=c
    if(!measures.has(c.measure)||c.diagnostic)continue
    const target=Object.hasOwn(state.targets,id)?state.targets[id]:null
    if(pinnable&&target!=null&&pinned(state,id))continue
    const initial=target??(model.creatorValues??model.values)[id]
    if(!Number.isFinite(initial))continue
    const bounds=Object.hasOwn(ranges,id)?ranges[id]:null
    const {min,max}=bounds?fitBounds(initial,bounds):c
    const unit=metric?Math.min(.35,(max-min)/90):2
    if(metric)quantum=.5
    if(unit>0)params.push({id,pinnable,...bounded(initial,min,max,unit,metric?25:30)})
  }
  return {params,probe:6,penalty:.004,iterations:4,quantum,
    change(x){
      const targets={...state.targets}
      let estimates
      x.forEach((d,i)=>{
        if(!d)return
        const p=params[i]
        targets[p.id]=p.value(d)
        if(p.pinnable){
          estimates??={...state.fitTargets}
          estimates[p.id]=targets[p.id]
        }
      })
      return {...state,targets,...(estimates?{fitTargets:estimates}:{}),solved:x.some(Boolean)?null:state.solved}
    }}
}

export function poseControls(ctx,state,views,support){
  const params=[],epic=state.engine==='epic'
  const seen=new Set(views.flatMap(v=>v.marks.map(m=>m.key)))
  const mirror=epic&&ctx.poseMirror
  // Unobserved depth can trade against projected limb length. Penalize
  // introducing a depth difference between ankles in a standing pose.
  const names=ctx.body.jointNames
  const feet=(epic?['foot_l','foot_r']:['l_foot','r_foot']).map(k=>names.indexOf(k)*3)
  const stride=m=>m.joints[feet[0]+2]-m.joints[feet[1]+2]
  const initialStride=stride(ctx.fitIdentity(false,state))
  const standing=views.some(v=>{
    const ankle=k=>v.marks.find(r=>r.key===k)?.photo
    return v.angle!=='Side'&&ankle(27)&&ankle(28)&&Math.abs(ankle(27).y-ankle(28).y)<.035
  })&&Math.abs(initialStride)<.08&&feet.every(i=>i>=0)

  function add(id,limit){
    const keys=mirror&&id.endsWith('_l')?[id,id.slice(0,-1)+'r']:[id]
    for(let axis=0;axis<3;axis++){
      const start=keys.map(k=>state.angles[k]?.[axis]??0)
      const lo=Math.max(-limit,...start.map(v=>-180-v)),hi=Math.min(limit,...start.map(v=>180-v))
      if(lo<=0&&hi>=0)params.push({lo,hi,set(angles,d){
        keys.forEach(k=>{
          const a=angles[k]=[...(angles[k]??[0,0,0])]
          a[axis]=Math.max(-180,Math.min(180,+(a[axis]+d).toFixed(2)))
        })
      }})
    }
  }
  if(epic){
    if([11,12,23,24].every(i=>seen.has(i)))add('spine_04',10)
    // Sagittal posture is only observed in profile. Counter-rotate the
    // thighs for pelvic tilt and the ribcage for lumbar bending.
    if(views.some(v=>v.angle==='Side')&&seen.has(23)&&seen.has(11)){
      for(const chain of [
        {pelvis:1,thigh_l:-1,thigh_r:-1,spine_01:-1},
        {spine_01:.55,spine_02:.45,spine_03:-.65,spine_04:-.35}
      ]){
        params.push({lo:-5,hi:5,set(angles,d){
          for(const [name,weight] of Object.entries(chain)){
            const a=angles[name]=[...(angles[name]??[0,0,0])]
            a[2]=Math.max(-180,Math.min(180,+(a[2]+d*weight).toFixed(2)))
          }
        }})
      }
    }
    if(seen.has(0))add('head',16)
    for(const [i,suffix] of ['_l','_r'].entries()){
      if(mirror&&i)continue
      const has=k=>seen.has(k+i)||mirror&&seen.has(k+1)
      if(has(13))add('upperarm'+suffix,95)
      if(has(15)&&has(13))add('lowerarm'+suffix,80)
      if(has(25))add('thigh'+suffix,55)
      if(has(27)&&has(25)){
        add('calf'+suffix,55)
        if(support?.planted)add('foot'+suffix,30)
      }
    }
  }else for(const [id] of momentumPoseControls){
    if([55,58,64,67].includes(id))continue
    const key=id<34?11:id<44?14:id<51?13:id<60?26:25
    if(!seen.has(key))continue
    const param=bounded(state.angles[id]??0,-90,90,1,id<34?18:80)
    params.push({...param,set:(a,d)=>a[id]=param.value(d)})
  }
  return {params,probe:2,penalty:.025,iterations:7,quantum:epic?.1:1,
    prior:m=>standing?[(stride(m)-initialStride)*65]:[],
    change(x){
      const angles={...state.angles}
      x.forEach((d,i)=>{if(d)params[i].set(angles,d)})
      return {...state,angles}
    }}
}

// For a large mismatch start from the closest standard stance before
// fitting rotations. Never replace hand-authored offsets or a partial pose.
export function seedPose(ctx,state,views){
  if(state.poseOffsets||Object.keys(state.angles).length||Object.keys(state.translations).length||
    !views.some(v=>v.angle!=='Side'&&v.marks.filter(r=>!r.vertex).length>=12))return state
  function cost(candidate){
    const m=ctx.fitIdentity(false,candidate)
    return views.flatMap(v=>v.measure(m,'pose').residual).reduce((n,r)=>n+r*r,0)
  }
  const start=cost(state)
  let best=state,lowest=start
  if(start<600)return state
  for(const pose of ['relaxed','a','t','contrapposto','stride','reach','squat']){
    if(pose===state.pose||!ctx.body.poses[pose])continue
    const candidate={...state,pose},loss=cost(candidate)
    if(loss<lowest){best=candidate;lowest=loss}
  }
  return lowest<start*.6?best:state
}

export function extremityControls(state,views,mode){
  const sides=new Set(views.flatMap(v=>v.marks.map(m=>m.side).filter(Boolean)))
  const params=[]
  for(const side of sides){
    const id=(mode==='hands'?'hand_':'foot_')+side[0]
    for(const axis of [0,1,2]){
      const value=state.angles[id]?.[axis]??0
      params.push({id,axis,...bounded(value,-180,180,1,mode==='hands'?32:16)})
    }
  }
  return {params,probe:2,quantum:.1,iterations:4,penalty:.02,change(x){
    const angles={...state.angles}
    x.forEach((d,i)=>{
      if(!d)return
      const {id,axis,value}=params[i]
      angles[id]=[...(angles[id]??[0,0,0])]
      angles[id][axis]=value(d)
    })
    return {...state,angles}
  }}
}

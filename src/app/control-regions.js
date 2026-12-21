import {neckSections} from '../survey/neck.js'
// Look up controls on the neutral surface. Triangle indices follow the same
// points through morphing, posing, camera changes and UV splits.
const face={
  skull:['Head','faceWidth','skullDepth','temples','forehead'],
  forhead:['Forehead','forehead','temples','browHeight','browArch'],
  eye:['Eyes','eyeSize','eyeOpen','eyeWidth','eyeTilt','eyeSpace','eyeHeight','eyeDepth'],
  brow:['Brows','browHeight','browArch','browDepth','eyeHeight'],
  cheek:['Cheek','cheekVolume','cheekbone','cheekHeight','faceWidth'],
  ear:['Ear','earSize','earHeight','earDepth','earAngle'],
  nose:['Nose','noseWidth','noseLength','noseDepth','bridge','tipAngle'],
  mouth:['Mouth','mouthWidth','upperLip','lowerLip','mouthHeight','mouthDepth','cornerLift'],
  jaw:['Jaw','jawWidth','jawHeight','chinWidth','chinLength'],
  chin:['Chin','chinLength','chinDepth','chinWidth','jawWidth']
}

function headRegion(body,i){
  let nearest='skull',distance=Infinity
  const p=body.anchor,x=p[3*i],y=p[3*i+1],z=p[3*i+2]
  for(const {id,vertex} of body.head.gizmos){
    const j=3*vertex
    const d=(p[j]-x)**2+(p[j+1]-y)**2+(p[j+2]-z)**2
    if(d<distance){nearest=id;distance=d}
  }
  if(y>1.61&&y<1.633&&z>.09&&Math.abs(x)<.063)return 'brow'
  return Object.keys(face).find(key=>nearest.startsWith(key))||'skull'
}

function digit(body,i){
  let best=0,name=''
  for(let j=body.offsets[i];j<body.offsets[i+1];j++){
    if(body.weights[j]>best){
      name=body.jointNames[body.jointIds[j]]
      best=body.weights[j]
    }
  }
  return /^(thumb|index|middle|ring|pinky|bigtoe|indextoe|middletoe|ringtoe|littletoe)_0[123]_/.exec(name)?.[1]
}

function momentumRegion(body,i,y,z){
  const has=k=>body.regions[k][i]>.45
  if(has('neck'))return 'neck_01'
  if(has('head'))return 'skull'
  if(has('shoulders'))return 'shoulders'
  if(has('hands'))return 'hand'
  if(has('arms'))return has('elbows')?'elbow':y>1.23?'bicep':y<1.12?'wrist':'forearm'
  if(has('ankles')&&z<.02)return 'ankle'
  if(has('feet'))return 'foot'
  if(has('legs')&&y<.85)return has('knees')?'knee':y<.5?'calf':'thigh'
  if(y<.99)return z<0?'gluteus':'pelvis'
  return y>1.18?'chest':'waist'
}

export function surfaceRegion(body,i){
  const y=body.anchor[3*i+1],z=body.anchor[3*i+2]
  if(body.engine==='momentum')return momentumRegion(body,i,y,z)
  const key=body.regionNames.reduce((best,k)=>body.regions[k][i]>body.regions[best][i]?k:best)
  if(key==='head')return headRegion(body,i)
  if(key==='hand'||key==='foot'){
    if(key==='foot'&&y>.055&&z<.075)return 'ankle'
    return digit(body,i)||key
  }
  if(key==='calf'&&y<.155)return 'ankle'
  if(key==='spine_03'||key==='spine_04')return y<1.17?'waist':'chest'
  return key==='groin'?'pelvis':key
}

// First entry is the local name. Numbers are Body Params IDs, strings are
// sculpt offsets. The remaining groups point at their own inspector pages.
const regions={
  thigh:['Thigh','thighDepth','seatBlend',11,6,12,7],
  knee:['Knee',12,13,11,6,'calfLength'],
  calf:['Calf',13,'calfLength',12,6],
  ankle:['Ankle',13,'innerAnkle','outerAnkle'],
  foot:['Foot'],hand:['Hand',26,19],
  wrist:['Wrist',19,25,26],
  forearm:['Forearm',25,16,19,18,'forearmProfile'],
  elbow:['Elbow',18,16,15,25],
  bicep:['Upper arm',17,15,'armProfile',18,29],
  shoulders:['Shoulders','shoulderDepth','shoulderRoot',21,14,'deltoid','shoulderSpan','shoulderLevel','trapezius','shoulderBlade',15],
  neck_01:['Neck','neckBlend',10,9,24,'neckLift',...neckSections.map(([id])=>id)],
  back:['Upper back','neckBlend','shoulderDepth',21,20,'posture','napeSlope','trapezius','neckBack','shoulderBlade',1],
  chest:['Chest',1,2,3,23],
  waist:['Waist','waistDepth','lumbarCurve',4,'taper','abdomen',8,20,3],
  pelvis:['Hips',7,8,'pelvicSpan','pelvisLift',4],
  gluteus:['Glutes','seatBlend','thighDepth','waistDepth',7,8]
}
const details={
  ankle:['ankles','ankleDepth','ankleBone'],foot:['length','feet','instep','archHeight','heelWidth','forefootWidth'],
  hand:['hands','palmWidth','palmLength','palmDepth','fingerSpacing'],wrist:['wristWidth','wristDepth'],
  chest:['size','projection','lift','spacing'],pelvis:['width','dip','high'],
  gluteus:['size','projection','roundness','lift','upper','lower','fold'],thigh:['transition','adductor']
}
const momentum={
  thigh:['thighs','thighLength','legLength','knees'],knee:['knees','thighs','calves','thighLength'],
  calf:['calves','knees','ankles','legLength'],ankle:['ankles','calves','footWidth'],
  foot:['footLength','footWidth','arch'],hand:['handSize','wrists'],wrist:['wrists','handSize','forearms'],
  forearm:['forearms','wrists','armLength'],elbow:['armLength','forearms','upperArms'],
  bicep:['upperArms','armLength','muscle'],shoulders:['shoulders','upperArms','chest'],
  neck_01:['neckWidth','neckLength','headSize'],skull:['headSize','neckWidth','neckLength'],
  chest:['chest','bust','depth','torsoLength'],waist:['waist','torsoLength','depth','hips'],
  pelvis:['hips','seat','waist','legLength'],gluteus:['seat','hips','thighs']
}

export function regionControls(ctx,key,catalog){
  const param=id=>({tab:'Body',sub:'Params',id,label:ctx.body.controls.find(c=>c.id===id).label})
  const shape=({area,id,label})=>({tab:area,sub:'Shape',id,label})
  const [title,...ids]=face[key]||regions[key]||[]
  if(ctx.s.engine==='momentum')return {title,items:momentum[key].map(param)}
  if(face[key]){
    const items=ids.map(id=>{
      const c=ctx.body.head.controls.find(c=>c.id===id)
      return shape({...c,area:c.group==='Eyes'?'Eyes':'Face'})
    })
    if(key==='skull')items.push(shape({area:'Face',id:'scale',label:'Head scale'}))
    return {title,items}
  }
  if(!title){
    const digits=catalog.digits.filter(c=>c.id.startsWith(key)&&c.kind==='shape')
    return {title:digits[0].group,items:digits.map(shape)}
  }
  const items=[]
  for(const id of ids){
    if(typeof id==='number')items.push(param(id))
    else if(ctx.s.custom)items.push({tab:'Body',sub:'Sculpt',id,label:catalog.offsets[id][0]})
  }
  const extra=[]
  const area={hand:'Hands',wrist:'Hands',ankle:'Feet',foot:'Feet'}[key]
  for(const id of details[key]||[]){
    if(area){
      const size=catalog.sizes[area].find(([k])=>k===id)
      extra.push(shape(size?{area,id,label:size[1]}:catalog.digits.find(c=>c.id===id)))
    }else if(!ctx.fixed){
      const region=key==='chest'?'breasts':'glutes'
      extra.push({tab:'Body',sub:'Params',id,region,label:catalog[region].find(c=>c.id===id).label})
    }
  }
  if(key==='ankle'||key==='gluteus')items.unshift(...extra)
  else items.push(...extra)
  return {title,items}
}

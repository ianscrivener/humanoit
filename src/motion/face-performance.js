// All lengths are relative to the outer eye span. Projecting onto the
// subject's own axes removes camera roll, translation and rigid head turns
// without posing the body. With metric XYZ input, depth is used directly.
const clamp=x=>Math.max(0,Math.min(1,x))
const sub=(a,b)=>a.map((v,i)=>v-b[i])
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0)
const unit=a=>a.map(x=>x/Math.hypot(...a))
const cross=([x,y,z],[u,v,w])=>[y*w-z*v,z*u-x*w,x*v-y*u]

export function faceMeasures(points,aspect=1){
  if(![468,478].includes(points?.length))return null
  const xyz=i=>{
    const p=points[i]
    if(Array.isArray(p))return [p[0],p[1]/aspect,p[2]]
    return [p?.x,p?.y/aspect,p?.z]
  }
  const a=xyz(33),b=xyz(263),width=Math.hypot(...sub(b,a))
  if(!(width>1e-6))return null
  const origin=a.map((v,i)=>(v+b[i])/2)
  const x=unit(sub(b,a)),z=unit(cross(x,sub(xyz(2),xyz(10)))),y=cross(z,x)
  const local=i=>{
    const d=sub(xyz(i),origin)
    return [dot(d,x)/width,dot(d,y)/width,dot(d,z)/width]
  }
  const chin=local(152),upper=local(13),lower=local(14)
  const f={opening:lower[1]-upper[1],chin:chin[1],jaw:chin[0],depth:chin[2],
    lipDepth:(upper[2]+lower[2])/2,mouthWidth:local(291)[0]-local(61)[0],
    mouth:(local(291)[0]+local(61)[0])/2}
  // The left half of an unmirrored image is the performer's right.
  for(const [side,outer,inner,top,bottom,brow,inside,corner,iris] of [
    ['Left',263,362,386,374,334,336,291,473],
    ['Right',33,133,159,145,105,107,61,468]
  ]){
    const o=local(outer),p=local(inner)
    f['lid'+side]=local(bottom)[1]-local(top)[1]
    f['brow'+side]=local(brow)[1]
    f['inner'+side]=local(inside)[1]
    f['lip'+side]=local(corner)[1]
    f['cheek'+side]=local(bottom)[1]
    if(points.length===478){
      const eye=local(iris)
      f['gaze'+side]=(eye[0]-p[0])/(o[0]-p[0])
      f['height'+side]=eye[1]-(o[1]+p[1])/2
    }
  }
  return Object.values(f).every(Number.isFinite)?f:null
}

// Measure excursion from a neutral reference, never absolute facial
// proportions. These estimates also drive captures without shape scores.
function excursions(f,ref){
  const delta=k=>f[k]-ref[k]
  const open=delta('opening'),drop=delta('chin'),shift=delta('jaw')
  const round=-delta('mouthWidth')/.12,advance=-delta('lipDepth')/.065
  const s={
    jawOpen:Math.max(open/.37,drop/.32),jawLeft:shift/.09,jawRight:-shift/.09,
    jawForward:-delta('depth')/.1,mouthLeft:delta('mouth')/.1,mouthRight:-delta('mouth')/.1,
    mouthPucker:Math.min(round,advance),mouthFunnel:Math.min(round,open/.09),
    browInnerUp:-(delta('innerLeft')+delta('innerRight'))/.18
  }
  for(const side of ['Left','Right']){
    const lid=delta('lid'+side),raise=-delta('brow'+side)
    // Opening the jaw can carry a relaxed mouth corner down slightly.
    const lift=-delta('lip'+side)
    const smile=lift<0?Math.min(0,lift+.22*Math.max(0,drop)):lift
    s['eyeBlink'+side]=-lid/Math.max(.028,.88*ref['lid'+side])
    s['eyeWide'+side]=lid/.045
    s['browDown'+side]=-raise/.07
    s['browOuterUp'+side]=raise/.1
    s['mouthSmile'+side]=smile/.09
    s['mouthFrown'+side]=-smile/.085
    s['cheekSquint'+side]=-delta('cheek'+side)/.045
    if('gaze'+side in f&&'gaze'+side in ref){
      const out=delta('gaze'+side)/.23,down=delta('height'+side)/.058
      s['eyeLookIn'+side]=-out
      s['eyeLookOut'+side]=out
      s['eyeLookDown'+side]=down
      s['eyeLookUp'+side]=-down
    }
  }
  return s
}

export function bindFacePerformance(names,poses){
  const rows=poses.map(({name,channels})=>{
    const weights=Object.entries(channels).map(([control,weight])=>[names.indexOf(control),weight])
    if(!weights.length||weights.some(([i,v])=>i<0||i>=263||!Number.isFinite(v)||v<0))
      throw Error('Update the face rig and its expression calibration before capturing.')
    return {name,weights}
  })
  if(!rows.length)throw Error('No calibrated facial expressions on this rig.')
  // Older calibrations omit a dedicated mouthClose shape. Only bind a
  // native fallback if the rig exposes every quadrant of the lip seam.
  const closure=['UL','DL','UR','DR'].map(side=>[names.indexOf('mouthLipsTogether'+side),1])
  if(!rows.some(row=>row.name==='mouthClose')&&closure.every(([i])=>i>=0&&i<263))
    rows.push({name:'mouthClose',weights:closure})
  const bind=values=>{
    const raw=new Float32Array(263)
    for(const {name,weights} of rows){
      const value=clamp(values[name]||0)
      if(!value)continue
      for(const [i,w] of weights)raw[i]=Math.min(1,raw[i]+w*value)
    }
    return raw
  }
  bind.hasLipClosure=rows.some(row=>row.name==='mouthClose')
  return bind
}

function average(mean,data,n){
  for(const [key,x] of Object.entries(data))if(Number.isFinite(x))
    mean[key]=key in mean?mean[key]+(x-mean[key])/n:x
}

// A video detector can couple opposite corners and retain a narrow gap
// between fully closed lids. Blend predicted actions with measured travel
// only when a neutral reference is available.
function combine(key,score,measured){
  if(key.startsWith('eyeBlink')){
    const closure=clamp((measured-.12)/.58)
    return Math.max(score,closure*clamp(score*3.5))
  }
  if(key.startsWith('browOuterUp'))return Math.max(score,.8*measured)
  if(key.startsWith('mouthSmile'))return .35*score+.65*measured
  if(key==='jawOpen')return Math.max(score,.9*measured)
  if(key.startsWith('eyeLook'))return .55*score+.45*measured
  return score
}

// Filter in seconds, so a slow webcam and a decoded file keep comparable
// timing. Short dropouts hold the last pose, then relax back to neutral.
export function performanceTracker(bind,{smoothing=.045,gain=1,calibration=.25}={}){
  let first,last,seen,count=0
  const reference={},baseline={},state={}
  function sample(t,input){
    if(!Number.isFinite(t)||t<0||t<last)throw Error('Capture timestamps must increase.')
    const dt=last==null?0:t-last
    last=t
    let targets={}
    // Depth templates already describe excursions from an explicit neutral
    // frame. Preserve fast closures at the start of a trimmed performance.
    if(input?.depthScores){
      first??=t
      seen=t
      count++
      targets=input.depthScores
    }else if(input?.measures){
      first??=t
      seen=t
      const {measures,scores={}}=input
      if(!count||t-first<calibration){
        average(reference,measures,++count)
        if(calibration){average(baseline,scores,count);return bind(state)}
      }
      const geometry=excursions(measures,reference)
      for(const [key,v] of Object.entries(geometry))targets[key]=clamp(v)
      for(const [key,v] of Object.entries(scores)){
        if(!Number.isFinite(v))continue
        const base=baseline[key]??0
        const response=clamp((v-base)/Math.max(.2,1-base))
        targets[key]=calibration&&key in targets?combine(key,response,targets[key]):response
      }
      // A bilabial closure can retain a small measured chin drop. With
      // jaw-only calibration, keep the original closed-jaw fallback.
      const drop=measures.chin-reference.chin
      if(bind.hasLipClosure&&calibration&&targets.mouthClose===undefined){
        // Landmark-only clips can show the chin dropping behind shut lips.
        // Require a small absolute aperture as well as a neutral-relative
        // gap so a slightly parted resting mouth does not force a seal.
        const gap=Math.max(measures.opening-.008,measures.opening-reference.opening)
        targets.mouthClose=clamp((drop-.012)/.022)*clamp((.014-gap)/.010)
      }
      const close=clamp(targets.mouthClose||0)
      const chin=bind.hasLipClosure?Math.min(.18,targets.jawOpen,clamp(drop/.32)):0
      targets.jawOpen+=(chin-targets.jawOpen)*close
      for(const side of ['Left','Right']){
        const open=1-targets['eyeBlink'+side]
        for(const key of ['eyeWide','eyeLookIn','eyeLookOut','eyeLookDown','eyeLookUp'])
          targets[key+side]=(targets[key+side]||0)*open
      }
    }else if(seen==null||t-seen<.12)return bind(state)
    for(const key of new Set([...Object.keys(state),...Object.keys(targets)])){
      const v=clamp(((targets[key]||0)-.018)*gain/.982)
      const previous=state[key]||0
      const fast=key.startsWith('eyeBlink')||key==='mouthClose'
      const tau=input?smoothing*(fast?.32:1):.12
      const alpha=dt&&tau?1-Math.exp(-dt/tau):1
      const filtered=previous+(v-previous)*alpha
      state[key]=filtered<.001?0:filtered
    }
    return bind(state)
  }
  return {sample,get calibrated(){return count>0&&seen-first>=calibration}}
}

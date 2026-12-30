import {primaryProportions,editProportions} from '../../epic/proportions.js'
import {folded} from '../../precision/solve/step.js'
import {bodyOutline,rows,reach} from '../../wizard/body-outline.js'
import {measure} from '../../wizard/comparison.js'
import {supportFeet} from './contact.js'
import {solve} from './solve.js'

// Use the same orthographic T, crown and soles as Body review. A segmented
// sleeve in profile is not a chest landmark. Only use cuts below the arms.
export function readT(pairs){
  const target={}
  for(const {angle,layer} of pairs){
    const image=layer.querySelector('img')
    if(!image?.naturalWidth)continue
    const view=angle==='Side'?'side':'front'
    try{measure(image,false,null,view,scan=>{target[angle]=bodyOutline(scan,view)})}
    catch{continue} // Poor separation: the landmark fit is still available.
  }
  return target.Front&&target.Side?target:null
}

// Intersect mesh edges at the same horizontal stations as the image.
// Vertical stations follow the hands as the span changes. No renderer,
// landmark confidence or camera re-estimation in the Jacobian.
export function meshT(body,{positions:p}){
  let top=-Infinity,bottom=Infinity,left=Infinity,right=-Infinity
  for(let j=0;j<p.length;j+=3){
    top=Math.max(top,p[j+1]);bottom=Math.min(bottom,p[j+1])
    left=Math.min(left,p[j]);right=Math.max(right,p[j])
  }
  const h=top-bottom,span=(right-left)/h
  const bands=rows.map(()=>[Infinity,-Infinity,Infinity,-Infinity])
  const arms=[-1,1].map(()=>reach.map(()=>[Infinity,-Infinity]))
  const t=body.triangles,half=span*.5
  for(let i=0;i<t.length;i++){
    const a=t[i]*3,b=t[i%3===2?i-2:i+1]*3
    const y=(top-p[a+1])/h,v=(top-p[b+1])/h,x=p[a]/h,u=p[b]/h
    if(v>y&&v>=rows[0]&&y<=rows.at(-1)){
      for(let k=0;k<rows.length&&rows[k]<=v;k++){
        if(rows[k]<y)continue
        const f=(rows[k]-y)/(v-y),r=bands[k]
        const X=x+(u-x)*f,Z=-(p[a+2]+(p[b+2]-p[a+2])*f)/h
        r[0]=Math.min(r[0],X);r[1]=Math.max(r[1],X)
        r[2]=Math.min(r[2],Z);r[3]=Math.max(r[3],Z)
      }
    }
    if(u!==x&&Math.min(y,v)<.4&&Math.max(Math.abs(x),Math.abs(u))>=half*reach[0]){
      const lo=Math.min(x,u),hi=Math.max(x,u)
      for(let side=lo<0?0:1;side<=(hi>0?1:0);side++)for(let k=0;k<reach.length;k++){
        const at=(side?half:-half)*reach[k]
        if(at<lo||at>hi)continue
        const Y=y+(v-y)*(at-x)/(u-x),r=arms[side][k]
        r[0]=Math.min(r[0],Y);r[1]=Math.max(r[1],Y)
      }
    }
  }
  return {h,Front:{span,cuts:bands.map(b=>b.slice(0,2)),
    arms:arms.map(a=>a.map(([y,v])=>[(y+v)/2,v-y]))},Side:{cuts:bands.map(b=>b.slice(2))}}
}

const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length
const center=([a,b])=>(a+b)/2
const width=([a,b])=>b-a

// Horizontal translation in the profile is arbitrary. Remove one offset
// for the entire torso, never one per row (which erases chest projection).
export function tErrors(ref,mesh){
  const out={arms:[],width:[],profile:[],legs:[]}
  const mm=mesh.h*1000
  for(const view of [ref.Front,ref.Back]){
    if(!view)continue
    out.arms.push((mesh.Front.span-view.span)*mm*.45)
    for(const [s,arm] of view.arms.entries())for(const [k,cut] of arm.entries()){
      if(!cut)continue
      const measured=mesh.Front.arms[s][k]
      out.arms.push((measured[0]-cut[0])*mm,(measured[1]-cut[1])*mm*.4)
    }
    for(const [i,cut] of view.cuts.entries()){
      if(!cut)continue
      const group=rows[i]<.5?out.width:out.legs
      group.push((width(mesh.Front.cuts[i])-width(cut))*mm*.5)
    }
  }
  const offset=mean(ref.Side.cuts.flatMap((v,i)=>v&&rows[i]<.5?[center(mesh.Side.cuts[i])-center(v)]:[]))
  for(const [i,cut] of ref.Side.cuts.entries()){
    if(!cut)continue
    const group=rows[i]<.5?out.profile:out.legs
    for(const j of [0,1])group.push((mesh.Side.cuts[i][j]-cut[j]-offset)*mm)
  }
  return out
}

// Signed gaps in the review frame, largest first. Landmark residuals use an
// estimated photo camera and can disagree with the sheet the artist sees.
const regions=[['chest',.26,.33],['waist',.34,.42],['hips',.43,.5],['thigh',.54,.69],['calf',.7,.85]]
export function tGaps(ref,mesh){
  const mm=mesh.h*1000,gaps=[]
  const add=(label,values)=>{if(values.length)gaps.push([label,Math.round(mean(values)*mm)])}
  // Below the hips a front cut spans both legs, including the gap between.
  for(const [label,lo,hi] of regions)for(const view of ['Front','Side'])
    add(label+(view==='Side'?' depth':lo>.5?' span across both legs':' width'),ref[view].cuts.flatMap((v,i)=>v&&rows[i]>=lo&&rows[i]<=hi?[width(mesh[view].cuts[i])-width(v)]:[]))
  for(const [s,arm] of ref.Front.arms.entries())
    add((s?'right':'left')+' of image arm height',arm.flatMap((v,k)=>v?[v[0]-mesh.Front.arms[s][k][0]]:[]))
  return gaps.filter(([,v])=>Math.abs(v)>=3).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,5)
}

// Limits per pass. Repeated passes start from the last accepted body, so
// a large difference still has to improve the outline at every step.
const passes=3
const limits={shoulderY:40,arm:12,upper:9,lower:9,chest:10,waist:9,hip:8,
  ribDepth:14,waistDepth:12,seatDepth:10,ribZ:32,waistZ:25,seatZ:22,
  kneeZ:16,ankleZ:16,thigh:8,calf:7,legDepth:9,shinDepth:8}
// Proportions apply after the Creator measurements. A pinned measurement
// keeps its number while they move the visible contour, so hold those too.
const holds={chest:['chest','ribDepth'],depth:['chest','ribDepth'],frontInterscye:['chest'],
  waist:['waist','waistDepth'],hips:['hip','seatDepth'],seat:['hip','seatDepth'],
  torsoLength:['shoulderY'],neckLength:['shoulderY'],upperArmLength:['arm'],lowerArmLength:['arm'],armLength:['arm'],
  upperArms:['upper'],elbows:['upper','lower'],wrists:['lower'],forearms:['lower'],
  thighs:['thigh','legDepth'],knees:['thigh','calf','legDepth','shinDepth'],calves:['calf','shinDepth']}
function controls(state,held){
  const params=[]
  for(const {id,unit,min,max} of primaryProportions){
    if(!limits[id]||held.has(id))continue
    const start=state.detail.proportions?.[id]??0,scale=unit==='mm'?2:1
    params.push({id,lo:Math.max(-limits[id],min-start)/scale,hi:Math.min(limits[id],max-start)/scale,
      apply:(values,angles,d)=>{values[id]=+(start+d*scale).toFixed(2)}})
  }
  for(const joint of ['upperarm','lowerarm']){
    params.push({id:joint,lo:-8,hi:8,apply(values,angles,d){
      for(const side of ['_l','_r']){
        const key=joint+side,angle=angles[key]=[...(angles[key]??[0,0,0])]
        angle[1]=+(angle[1]+d*.5).toFixed(2)
      }
    }})
  }
  return {params,probe:1,penalty:.12,iterations:5,refresh:3,quantum:.1,
    change(x){
      const detail={...state.detail,proportions:{...state.detail.proportions}},angles={...state.angles}
      const values=editProportions(detail)
      x.forEach((d,i)=>{if(d)params[i].apply(values,angles,d)})
      return {...state,detail,angles}
    }}
}

const metrics=errors=>Object.values(errors).map(row=>mean(row.map(Math.abs)))
const useful=view=>view.span>.65&&view.span<1.45&&view.arms.every(arm=>arm.filter(Boolean).length>=6)
async function fitT(ctx,state,ref,progress,held,rest){
  const {body}=ctx,model=s=>ctx.fitIdentity(false,s),base=model(state)
  const support=supportFeet(body,base,[{angle:'Side'},{angle:'Front',marks:[]}])
  const errors=m=>tErrors(ref,meshT(body,m))
  const before=metrics(errors(base))
  if(!before.every(Number.isFinite))return
  const config=controls(state,held)
  let best
  config.valid=(_,m)=>support.valid(m)&&!folded(body.triangles,rest,m.restPositions,body.vertexCount)
  config.observe=(candidate,m,x,end)=>{
    const after=metrics(errors(m))
    if(!after.every((v,i)=>v<=before[i]+1.5)||mean(after)>=mean(before)-.35||best&&mean(after)>=mean(best.info.after))return
    best={state:candidate,info:{mode:'outline',before,after,ids:config.params.filter((_,i)=>x[i]).map(p=>p.id),end}}
  }
  await solve(config,s=>{
    const m=model(s)
    const residual=Object.values(errors(m)).flatMap(row=>row.map(v=>v*Math.sqrt(2/(1+Math.hypot(1,v/20)))*3/Math.sqrt(row.length)))
    return {model:m,residual}
  },()=>progress('Matching T-pose arms, torso and legs'))
  return best
}

// The photo objective may prefer a camera adjustment that the fixed review
// camera cannot reproduce. Keep the saved identity as an alternate seed.
export async function refineT(ctx,fit,seed,ref,progress,pins=[]){
  if(!ref||seed.pose!=='t'||!seed.detail||!useful(ref.Front)||ref.Side.cuts.slice(0,16).filter(Boolean).length<12)return fit
  if(ref.Back&&(!useful(ref.Back)||Math.abs(ref.Front.span-ref.Back.span)>.06))ref={...ref,Back:null}
  const rates=s=>metrics(tErrors(ref,meshT(ctx.body,ctx.fitIdentity(false,s))))
  const initial=rates(seed)
  if(!initial.every(Number.isFinite))return fit
  const improves=after=>after.every((v,i)=>v<=initial[i]+1.5)&&mean(after)<mean(initial)-.35
  const start=fit.state!==seed&&improves(rates(fit.state))?fit:{state:seed,results:[]}
  const pinned=ctx.body.controls.filter(c=>pins.includes('body.'+c.id))
  const held=new Set(pinned.flatMap(c=>holds[c.measure]??[])),ids=new Set()
  const rest=ctx.fitIdentity(false,start.state).restPositions.slice()
  let best
  for(let pass=0;pass<passes;pass++){
    const better=await fitT(ctx,best?.state??start.state,ref,progress,held,rest)
    if(!better||!improves(better.info.after))break
    best=better
    for(const id of better.info.ids)ids.add(id)
  }
  if(!best)return start
  const {after,end}=best.info
  const gaps=tGaps(ref,meshT(ctx.body,ctx.fitIdentity(false,best.state)))
  return {state:best.state,results:[...start.results,{mode:'outline',before:initial,after,changed:ids.size,end,gaps}]}
}

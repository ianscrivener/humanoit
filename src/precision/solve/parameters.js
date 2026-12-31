// All automatic fits write the same named values as the two inspectors.
// Each variable is travel relative to a snapshot, including preset defaults.
import {controls,allPresets} from '../../head/catalog.js'
import {folded} from './step.js'
import {anatomy} from '../../head/anatomy.js'
// Facial samples cannot see the rear skull. Offer its depth only when the
// caller has a scan that covers it.
export function sliders(h,split=false,includeGroom=false,cranium=false){
  const out=[]
  function add(key,label,region,initial,side,shape){
    const lo=Math.max(...initial.map(v=>-100-v)),hi=Math.min(...initial.map(v=>100-v))
    if(hi-lo<.5)return
    out.push({key,label,region,lo,hi,side,shape,set(head,d){
      const value=i=>Math.max(-100,Math.min(100,initial[i]+d))
      if(shape){(head.values??={})[key]=value(0);return}
      const a=head.anatomy??={}
      for(const [i,s] of (side?[side]:['left','right']).entries()){
        const map=a[s]??={}
        if(value(i))map[key]=value(i)
        else delete map[key]
      }
    }})
  }
  for(const {id,label,group} of controls){
    if(group==='Ears'||(id==='skullDepth'&&!cranium))continue
    add(id,label,group,[h.values?.[id]??allPresets[h.preset]?.values?.[id]??0],null,true)
  }
  for(const [region,items] of Object.entries(anatomy)){
    for(const {id,label,structural,frame,groom,manual} of items){
      if(manual||(groom&&!includeGroom)||id.startsWith('pivot')||id.endsWith('Glide'))continue
      const read=k=>h.anatomy?.[k]?.[id]??0
      if((groom||split)&&!structural&&!frame&&['Lower jaw','Cheeks','Outline','Chin','Tissue','Brows','Eyes'].includes(region)){
        for(const s of ['left','right'])add(id,label,region,[read(s)],s)
      }else add(id,label,region,[read('left'),read('right')])
    }
  }
  return out
}
export function adjusted(base,params,x){
  const h={...base,values:{...base.values}}
  if(base.anatomy)h.anatomy=Object.fromEntries(Object.entries(base.anatomy).map(([s,v])=>[s,{...v}]))
  x.forEach((d,i)=>{if(d)params[i].set(h,d)})
  return h
}
export function protectedPoints(rig,h){
  const ids=new Set(h.pins||[])
  const marks=ids.size&&rig?rig.markers(h).filter(m=>ids.has(m.id)||ids.has(m.vertex)).map(m=>m.vertex):[]
  if(h.precision?.strength!==0)for(const [id,v] of Object.entries(h.precision?.points||{})){
    if(!v[0]&&!v[1]&&!v[2])marks.push(+id)
  }
  return marks
}
export function displaced(a,b,i){
  const k=3*i
  return Math.hypot(a[k]-b[k],a[k+1]-b[k+1],a[k+2]-b[k+2])>.0001
}

// Compare like poses. The original identity may already have close contacts,
// so reject newly collapsed or reversed triangles relative to that same pose.
export function motionGuard(rig,data,head,includeRest=false){
  if(!rig)return ()=>true
  const poses=['blink','smile',{jawOpen:.65}]
  if(includeRest)poses.unshift({})
  const evaluate=(h,expression)=>rig.apply({positions:data.anchor},{...h,expression,rawExpression:{}}).head.anchor
  const refs=poses.map(p=>evaluate(head,p))
  return h=>poses.every((p,i)=>!folded(data.triangles,refs[i],evaluate(h,p)))
}

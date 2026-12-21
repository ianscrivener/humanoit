// Re-intersect the fitted mesh. The solver's spans were frozen before the
// last step and cannot describe the committed contour. Units are projected
// model millimetres, not inferred physical measurements of the subject.
export function bodyResiduals(views,model){
  const gaps=new Map()
  for(const view of views){
    view.sample?.(model)
    for(const {region,width,lo,hi} of view.spans){
      const t=Number(region.slice(5))
      const label=region.startsWith('torso')?(t<.5?'chest':t<.71?'waist':'hips'):region.match(/^[a-z]+/)?.[0]
      const mm=Math.round(1000*(width-(hi-lo)))
      if(!label||!Number.isFinite(mm))continue
      const old=gaps.get(label)
      if(!old||Math.abs(mm)>Math.abs(old.mm))gaps.set(label,{label,angle:view.angle,mm})
    }
  }
  const front=views.find(v=>v.angle==='Front')
  const arms=[]
  if(front?.pointFor){
    const point=front.pointFor(model)
    const {y,height}=front.measure(model,'photo').placement
    for(const {key,id,photo} of front.marks){
      if(key<11||key>16||!Number.isInteger(key))continue
      const joint=point(model.joints,id)
      const mm=Math.round(1000*(joint.y-y-height*(photo.y+.5)))
      if(Number.isFinite(mm))arms.push({label:['shoulder','elbow','wrist'][Math.floor((key-11)/2)]+(key%2?' L':' R'),mm})
    }
  }
  const worst=arms.sort((a,b)=>Math.abs(b.mm)-Math.abs(a.mm))[0]
  const arm=worst?'Front '+worst.label+' '+Math.abs(worst.mm)+' mm '+(worst.mm===0?'level':worst.mm>0?'high':'low')+'. ':''
  if(!gaps.size)return arm+'No reliable silhouette widths. Check crops and occlusions.'
  const rows=[...gaps.values()].sort((a,b)=>Math.abs(b.mm)-Math.abs(a.mm))
  return arm+'Largest projected width gaps (mm, + wider): '+rows.map(({angle,label,mm})=>
    angle+' '+label+' '+(mm>0?'+':'')+mm).join(', ')+'. Missing regions unmeasured.'
}

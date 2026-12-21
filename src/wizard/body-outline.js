// Compare the visible T at a common crown-to-floor height. Coordinates are
// fractions of stature, y down. Pixel gaps are not real-world measurements.
const median=xs=>xs.sort((a,b)=>a-b)[Math.floor(xs.length/2)]
export const rows=[.265,.28,.295,.31,.325,.34,.355,.37,.385,.4,.415,.43,.445,.46,.475,.49,
  .54,.56,.58,.6,.62,.64,.66,.68,.70,.72,.74,.76,.78,.80,.82,.84,.86,.88,.90]
export const reach=[.36,.43,.50,.57,.64,.71,.78,.85]
export function bodyOutline({component,w,top,end,center,left,right},profile){
  const height=end-top,side=profile==='side'
  const cuts=rows.map(t=>{
    const y=top+Math.floor(t*height)
    const a=(left[y]-center)/height,b=(right[y]-center)/height
    if(b<=a||b-a>(side?.31:.43))return null
    return [a,b]
  })
  if(side)return {cuts}
  const upper=new Int32Array(w).fill(end),lower=new Int32Array(w)
  let min=w,max=0
  for(const p of component){
    const x=p%w,y=Math.floor(p/w)
    if(y<top+.07*height||y>=top+.4*height)continue
    min=Math.min(x,min);max=Math.max(x,max)
    upper[x]=Math.min(upper[x],y)
    lower[x]=Math.max(lower[x],y+1)
  }
  const span=(max+1-min)/height
  const arms=[-1,1].map(sign=>reach.map(t=>{
    const x=Math.floor(center+sign*t*span*height/2)
    const size=(lower[x]-upper[x])/height
    if(!(size>.008&&size<.13))return null
    return [(upper[x]+lower[x]-2*top)/(2*height),size]
  }))
  return {span,cuts,arms}
}

function armLevel(view,i){
  const ys=view.arms[i].flatMap(v=>v?[v[0]]:[])
  if(ys.length>=5)return median(ys)
}

function lead(view){
  const at=(a,b)=>view.cuts.flatMap((v,i)=>v&&rows[i]>=a&&rows[i]<=b?[v[0]]:[])
  const chest=at(.265,.31),waist=at(.35,.39)
  if(chest.length>=3&&waist.length>=2)return median(waist)-median(chest)
}

// Only block unmistakable discrepancies. A smaller mismatch still belongs
// on the draft sheet, where the artist can see its direction and size.
export function bodyDifference(reference,result,angle){
  const pct=v=>(100*Math.abs(v)).toFixed(1)+'% of height'
  if(angle==='side'){
    const d=lead(result)-lead(reference)
    if(Math.abs(d)>.006)return {text:'Chest relative to waist '+pct(d)+(d>0?' forward':' back'),block:Math.abs(d)>.018}
  }else{
    const delta=[0,1].map(i=>armLevel(reference,i)-armLevel(result,i))
    const i=!Number.isFinite(delta[0])||Math.abs(delta[1])>Math.abs(delta[0])?1:0,d=delta[i]
    if(Math.abs(d)>.006){
      const same=d*delta[1-i]>0&&Math.abs(delta[1-i]-d)<.006
      return {text:(same?'Arms':i?'Right of image':'Left of image')+' '+pct(d)+(d>0?' high':' low'),block:Math.abs(d)>.018}
    }
  }
}

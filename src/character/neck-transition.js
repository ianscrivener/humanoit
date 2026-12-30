// In the fitted bind the body-only and face-only islands have disjoint
// height ranges once the transition band is set aside. Recreate their
// hard stops before aligning the collar. Heights are in bind metres.
export function neckPortrait(card,originMesh,count){
  const fit=card.fit,band=fit.neckTransition
  if(band===undefined)return card
  if(band?.version!==1||Object.hasOwn(fit,'gains')||!Number.isSafeInteger(count)||count<3||
     originMesh.length<3*count||!Number.isFinite(band.split)||!Array.isArray(band.ids)||
     !Array.isArray(band.weights)||!band.ids.length||band.ids.length>=count||
     band.ids.length!==band.weights.length)throw Error('Invalid neck transition')
  const {ids,weights,split}=band,gains=new Array(count)
  let next=0,lower=0,upper=0
  for(let v=0;v<count;v++){
    const y=originMesh[3*v+1]
    if(!Number.isFinite(y))throw Error('Invalid neck height')
    if(ids[next]===v){
      const w=weights[next++]
      if(!(w>0&&w<1&&Math.fround(w)===w))throw Error('Invalid neck influence')
      gains[v]=w
    }else if(y<split){
      lower++
      gains[v]=0
    }else{
      upper++
      gains[v]=1
    }
  }
  if(next!==ids.length||!lower||!upper)throw Error('Invalid neck partition')
  return {...card,fit:{...fit,gains}}
}

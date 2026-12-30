// Extend the sparse detail field by a single ring. Only directly measured
// neighbors contribute. The small taper also bounds the effect of a newly
// exposed neighbor on the shallow-detail filter.
export function reliefBand(skin,field,adjacent,points,sourceLength){
  const n=adjacent.length
  if(!(field instanceof Float32Array)||n!==field.length||n>65536||points.length<n*3||
     !field.every(w=>w>=0&&w<=1))throw Error('Invalid relief field')
  const sources=new Int32Array(n).fill(-1)
  let count=0
  for(const [i,w] of field.entries())if(w>0)sources[i]=3*count++
  if(!count||3*count!==sourceLength)throw Error('Invalid relief support')
  const ids=[],gains=[],fade=[],rows=[]
  for(let i=0;i<n;i++){
    if(field[i]>0){
      ids.push(i)
      gains.push(field[i])
      fade.push(1)
      continue
    }
    const neighbors=[]
    let norm=0,average=0
    for(const j of adjacent[i])if(field[j]>0){
      const a=3*i,b=3*j
      const d=Math.hypot(points[a]-points[b],points[a+1]-points[b+1],points[a+2]-points[b+2])
      if(!(d>0&&Number.isFinite(d)))throw Error('Invalid relief border spacing')
      neighbors.push([sources[j],1/d])
      norm+=1/d
      average+=field[j]/d
    }
    if(!neighbors.length)continue
    rows.push({dst:3*ids.length,norm,neighbors})
    ids.push(i)
    gains.push(average/norm)
    fade.push(2**-19*neighbors.length/adjacent[i].size)
  }
  function evaluate(index){
    const sample=skin.evaluate(index),out=new Float32Array(3*ids.length)
    for(const [i,v] of ids.entries()){
      const j=sources[v]
      if(j<0)continue
      for(let k=0;k<3;k++)out[3*i+k]=sample[j+k]
    }
    for(const {dst,norm,neighbors} of rows)for(let k=0;k<3;k++){
      let sum=0
      for(const [j,w] of neighbors)sum+=sample[j+k]*w
      out[dst+k]=sum/norm
    }
    return out
  }
  return {reliefIds:Uint16Array.from(ids),reliefMask:Float32Array.from(gains),
    reliefFade:Float32Array.from(fade),reliefModel:{count:skin.count,evaluate}}
}

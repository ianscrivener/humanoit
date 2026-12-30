// For a single in-memory cache. Compare the exact offset strings (including
// saved donors) and give each replacement a fresh token. This keeps 192 kB
// per wrap out of repeated JSON serialization while still noticing edits
// made in place. Durable keys and files always use the actual payload.
export function headCacheKey(){
  const layers=[]
  let next=0
  function compact(layer,index){
    if(typeof layer?.offsets!=='string')throw Error('Invalid scan wrap · length')
    if(layers[index]?.text!==layer.offsets)layers[index]={text:layer.offsets,id:++next}
    return {...layer,offsets:layers[index].id}
  }
  return (head,...context)=>{
    // Keep the fast native stringifier for ordinary heads without donors.
    if(!head?.blendFinishes?.length&&!head?.appliedBlends?.length&&!(head?.blend&&Object.keys(head.blend).length)){
      const wrapped=head?.wrap!==undefined
      layers.length=wrapped?1:0
      return JSON.stringify([wrapped?{...head,wrap:compact(head.wrap,0)}:head,...context])
    }
    let index=0
    const key=JSON.stringify([head,...context],(name,value)=>
      name==='wrap'&&value!==undefined?compact(value,index++):value)
    layers.length=index
    return key
  }
}

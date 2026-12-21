// Imported geometry can dwarf the rest of a project. Share only immutable
// copies of validated numeric buffers. Live edits and restored files retain
// ordinary, writable arrays. Never trust a mutable array's identity alone.
const keys=['positions','indices','uv']
const copies=new WeakMap()
function equal(a,b){
  if(a===b)return true
  if(!b||a.length!==b.length)return false
  for(let i=0;i<a.length;i++)if(!Object.is(a[i],b[i]))return false
  return true
}
function immutable(array){
  if(Object.isFrozen(array))return array
  let copy=copies.get(array)
  if(!equal(array,copy)){
    copy=Object.freeze(array.slice())
    copies.set(array,copy)
  }
  return copy
}

// Replace only mesh buffers with local slots before cloning or comparing.
// Geometry metadata, materials, fit, baked data and controls stay by value.
function extract(state){
  const buffers=[]
  const wardrobe=state.wardrobe
  if(!wardrobe?.items?.some(item=>item.geometry?.parts))return {doc:state,buffers}
  const items=wardrobe.items.map(item=>{
    if(!item.geometry?.parts)return item
    const parts=item.geometry.parts.map(part=>{
      const result={...part}
      for(const key of keys){
        if(!Array.isArray(part[key]))continue
        result[key]=buffers.length
        buffers.push(immutable(part[key]))
      }
      return result
    })
    return {...item,geometry:{...item.geometry,parts}}
  })
  return {doc:{...state,wardrobe:{...wardrobe,items}},buffers}
}
export function restoreHistory(state){
  return copyForHistory(state,true)
}
export function copyForHistory(state,restore=false){
  const {doc,buffers}=extract(state)
  const result=structuredClone(doc)
  if(buffers.length)for(const item of result.wardrobe.items){
    for(const part of item.geometry?.parts??[]){
      for(const key of keys){
        if(!Number.isInteger(part[key]))continue
        const array=buffers[part[key]]
        if(restore){
          part[key]=array.slice()
          copies.set(part[key],array)
        }else part[key]=array
      }
    }
  }
  return result
}
export function meshComparison(state){
  const {doc,buffers}=extract(state)
  return {json:JSON.stringify(doc),buffers}
}
export function sameComparison(a,b){
  return a.json===b.json&&a.buffers.length===b.buffers.length&&a.buffers.every((array,i)=>equal(array,b.buffers[i]))
}

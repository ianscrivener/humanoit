// Hides the skin under fitted garments. Only the draw gets another index, with
// the covered triangles collapsed: picking, sculpting, exports and solvers keep
// the body as it is. Takes the render and shadow hooks of the mesh, so anything
// which chains onBeforeRender has to be installed after it.
import {BufferAttribute} from 'three'

// head: vertex numbers below it are never hidden.
export function hiddenSkin(mesh,head){
  const copies=new WeakMap()
  let used=[],hidden=null,swapped=null
  // A draw which throws skips the "after" hook: the collapsed index then stays
  // on the geometry until the next draw or figure update puts it back.
  function restore(){
    if(!swapped)return
    swapped.geometry.setIndex(swapped.index)
    swapped=null
  }
  // list: {count,bits} records of a skin, one bit per body vertex.
  function set(list,count){
    const next=list?.filter(record=>record.count===count)??[]
    if(next.length===used.length&&next.every((record,i)=>record===used[i]))return
    used=next
    hidden=next.length?new Uint8Array(count):null
    for(const {bits} of next){
      const bytes=atob(bits)
      for(let v=head;v<count;v++)if(bytes.charCodeAt(v>>3)>>(v&7)&1)hidden[v]=1
    }
  }
  function collapsed({index,drawRange:{start,count},userData:{toWelded,contactLayout}}){
    const end=Math.min(index.count,start+count)
    let copy=copies.get(index)
    if(copy&&copy.used===used&&copy.version===index.version&&copy.start===start&&copy.end===end)return copy.out
    const out=copy?.out??new BufferAttribute(new index.array.constructor(index.array.length),1)
    copies.set(index,copy={out,used,start,end,version:index.version})
    const array=out.array
    array.set(index.array)
    // Refinement vertices follow the body's own and stay visible.
    const base=contactLayout?.base??Infinity
    const covered=v=>v<base&&hidden[toWelded?toWelded[v]:v]
    for(let i=start;i<end;i+=3)
      if(covered(array[i])&&covered(array[i+1])&&covered(array[i+2]))array[i+1]=array[i+2]=array[i]
    out.needsUpdate=true
    return out
  }
  function swap(material){
    restore()
    const {geometry}=mesh,{index}=geometry
    if(!hidden||!index||material.wireframe)return
    const out=collapsed(geometry)
    swapped={geometry,index}
    geometry.setIndex(out)
  }
  mesh.onBeforeRender=(renderer,scene,camera,geometry,material)=>swap(material)
  mesh.onBeforeShadow=(renderer,object,camera,shadowCamera,geometry,material)=>swap(material)
  mesh.onAfterRender=mesh.onAfterShadow=restore
  return {set,restore}
}

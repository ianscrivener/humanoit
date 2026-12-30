import {Group} from 'three'
import {garmentSupport} from '../clothing/support.js'
import {createTailored} from './tailor.js'
import {contactLimit} from './ease.js'
import {createSatin} from './satin.js'
import {createWrap} from './wrap.js'
import {loadGarment,readLocalGLB} from './import.js'

export const wardrobeItems={
  outer:[{id:'none',name:'No outer layer'},{id:'warmup',name:'Warm-up jacket'}],
  bottom:[{id:'none',name:'No bottoms'},{id:'trousers',name:'Track trousers'},{id:'longskirt',name:'Satin skirt'}],
  head:[{id:'none',name:'No headwear'},{id:'scarf',name:'Draped headscarf'}]
}
const factories={
  scarf:createWrap,
  longskirt:createSatin,
  warmup:body=>createTailored(body,true),
  trousers:body=>createTailored(body,false)
}
export function createWardrobe(body){
  const group=new Group(),stock=new Map(),imports=new Map()
  group.name='Wardrobe'
  let safety
  const pending=new Map()
  let disposed=false
  function add(slot,id,m,look,limit,coat){
    if(!id||id==='none')return
    if(id!=='custom'&&garmentSupport(body,m,{type:id}).status!=='available')return
    if(id!=='custom'&&!stock.has(id)&&factories[id])stock.set(id,factories[id](body))
    const piece=id==='custom'?imports.get(slot):stock.get(id)
    if(!piece)return
    const mesh=piece.update(m,look,limit,coat)
    group.add(mesh)
    return mesh
  }
  function update(m,look={}){
    group.clear()
    group.visible=look.clothing!==false
    if(!group.visible)return
    const limit=look.outer==='warmup'||look.bottom==='trousers'?(safety??=contactLimit(body))(m):null
    add('bottom',look.bottom,m,look,limit)
    const coat=add('outer',look.outer,m,look,limit)
    add('head',look.head,m,look,limit,coat?.geometry?.attributes.position.array)
  }
  async function importGLB(bytes,options={}){
    const slot=options.slot||'outer'
    if(disposed)throw Error('Wardrobe has been disposed.')
    const request=Symbol()
    pending.set(slot,request)
    const ready=await loadGarment(body,bytes,options)
    if(disposed||pending.get(slot)!==request){
      ready.dispose()
      throw Error('A newer garment selection replaced this import.')
    }
    removeImport(slot)
    imports.set(slot,ready)
    return ready.info
  }
  function removeImport(slot){
    pending.delete(slot)
    imports.get(slot)?.dispose()
    imports.delete(slot)
  }
  function dispose(){
    disposed=true
    for(const piece of stock.values())piece.dispose()
    for(const slot of imports.keys())removeImport(slot)
    stock.clear()
    group.clear()
    group.removeFromParent()
  }
  return {group,update,dispose,importGLB,removeImport,readLocalGLB}
}

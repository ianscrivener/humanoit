import {nightDesigns} from './night.js'
import {includedAccessories,conflicts,garmentSlot} from './definitions.js'
import {starter} from '../content/starter.js'
import {addGarment,createGarment,createWardrobe,editRegion,moveGarment,setFabric} from './wardrobe.js'
import {sewnPreset,sewnRegions} from './sewn-presets.js'
import {applySheerKnit} from './stocking-material.js'
import {dyeNightTights} from './night-hosiery.js'
import {applyKnifePleats} from './pleated-skirt.js'

// Fit each preset to its wearer with fresh garment IDs and drape.
export function accessoryPresets(pack){
  return pack.designs.map(design=>({
    id:design.id,type:pack===includedAccessories?design.id:'accessory',name:design.name,
    accessory:{packageId:pack.id,version:pack.version,design}
  }))
}
const jewelryPresets=accessoryPresets(includedAccessories)
export const garmentPresets=[...starter.garments,...jewelryPresets]
// Keep old outfits and Reset working without a second card for the same knit.
const findPreset=id=>garmentPresets.find(p=>p.id===(id==='knitTuck'?'knitCrew':id))

export function wearAccessorySet(state,pack){
  // Stage the additions together so a full wardrobe cannot leave a partial set.
  const wardrobe=state.wardrobe??createWardrobe()
  const next={look:{...state.look},wardrobe:{...wardrobe,items:wardrobe.items.slice()}}
  for(const preset of accessoryPresets(pack).reverse())addAccessory(next,preset)
  state.wardrobe=next.wardrobe
  Object.assign(state.look,next.look)
}
export const wearSilverSet=state=>wearAccessorySet(state,includedAccessories)

export function addAccessory(state,preset){
  const item=addGarment(state.wardrobe??=createWardrobe(),preset.type,{accessory:preset.accessory})
  state.look.clothing=true
  state.look.shade='studio'
  return item
}
const outsideIn=['eyes','hat','neck','collar','belt','ribbon','coat','feet','dress','top','bottom','base','stocking']
const depthOf=type=>outsideIn.indexOf(garmentSlot(type)??type)

const alternatives={
  sweater:['sandTop','dressShirt'],pleats:['sandShorts'],
  // Fitted coats are cut close to the skin and leave no room for loose cloth.
  dressShirt:['sandTop','sweater','jacket','motoJacket','checkShirt'],motoJacket:['dressShirt'],checkShirt:['dressShirt'],
  sandTop:['sandTop','sweater','jacket','dressShirt'],sandShorts:['sandShorts','skirt']
}

// A sewn preset layers and conflicts like the fitted garment it resembles.
const sewnAs=item=>item.type==='custom'?findPreset(item.preset)?.sewn:undefined
const layerType=item=>sewnAs(item)??item.type

export function addGarmentPreset(state,kind,wearer){
  const preset=findPreset(kind)
  if(!preset)throw Error('Choose a valid garment preset.')
  if(preset.accessory)return addAccessory(state,preset)
  const w=state.wardrobe??=createWardrobe()
  // Keep the starter pieces as editable alternatives when changing looks.
  const item=addGarment(w,preset.type,preset.sewn?sewnPreset(preset,wearer):{name:preset.name,preset:kind})
  for(const other of w.items){
    if(other!==item&&(alternatives[kind]?.includes(sewnAs(other)?other.preset:other.type)||conflicts(layerType(item),layerType(other))))other.visible=false
  }
  state.look.clothing=true
  state.look.shade='studio'
  configure(item,kind)
  if(kind==='lockChain'&&w.items.some(i=>i.type==='tourTee'&&i.visible))item.regions.whole.fit.offset=40
  if(kind==='crossChain'&&w.items.some(i=>i.type==='laceTie'&&i.visible))Object.assign(item.regions.whole.fit,{offset:0,fine:true})
  if(kind==='tights')state.look.stockings=0
  if(kind==='pleats'||preset.slot==='bottom'||preset.slot==='dress')state.look.skirt=false
  // Insert beneath outer pieces even if tights are added last. Never
  // reorder layers the user already arranged.
  const depth=depthOf(layerType(item))
  const index=w.items.findLastIndex(i=>{
    const layer=depthOf(layerType(i))
    return layer>=0&&layer<depth
  })
  if(index>0)moveGarment(w,item.id,index)
  return item
}

// Stage a complete look independently so a failed addition cannot alter a project.
export function makeLook({ids},body){
  const state={look:{},wardrobe:createWardrobe()}
  for(const id of ids)addGarmentPreset(state,id)
  for(const item of state.wardrobe.items){
    if(item.preset==='tights')dyeNightTights(item,ids,body)
    if(item.type==='crossChain'&&ids.includes('laceTie'))Object.assign(item.regions.whole.fit,{offset:0,fine:true})
    if(item.type==='lockChain'&&ids.includes('tourTee'))item.regions.whole.fit.offset=40
  }
  return state.wardrobe
}

function configure(item,kind,knitVersion=2){
  if(kind==='knitTuck')item.regions.whole.fit.height=100
  else if(kind==='plaidInk')nightDesigns.plaidMini.inkPlaid(item)
  else if(kind==='garter'){
    setFabric(item,'whole','satin')
    editRegion(item,'whole','material','shader','woven')
    editRegion(item,'whole','material','color','#b1b2b0')
    const {band,bow}=item.regions
    band.fit.height=100
    Object.assign(band.contact,{width:16,ratio:78,stiffness:105,depth:1.5,bulge:65})
    Object.assign(bow.fit,{fan:true,turn:10})
    item.region='whole'
  }else if(kind==='tights'){
    item.damageProfile='staged'
    applySheerKnit(item,knitVersion)
    item.regions.band.fit.highTop=true
    item.regions.band.contact.enabled=false
    item.region='leg'
  }else if(kind==='pleats'){
    applyKnifePleats(item)
    editRegion(item,'whole','material','color','#6d8356')
    editRegion(item,'whole','material','weaveTiling',14.5)
  }
}

// Keep Reset tied to the design after renaming, duplicating or reopening it.
// Legacy garments without a preset still use their original template defaults.
export function presetRegions(item){
  if(item.accessory)return createGarment(item.type,{id:item.id,accessory:item.accessory}).regions
  const preset=findPreset(item.preset)
  if(preset?.type!==item.type)return
  if(preset.sewn)return item.pattern&&sewnRegions(item)
  const base=createGarment(item.type,{id:item.id})
  // A reset retains each region's chosen response, including legacy tights.
  configure(base,item.preset,key=>item.regions[key].material.knitVersion??1)
  return base.regions
}

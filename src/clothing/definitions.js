import {nightPresets} from '../content/night.js'
import silver from '../content/silver-jewelry.json' with {type:'json'}
import {accessoryPackage} from '../content/accessories.js'
import {isSheer} from './shader-settings.js'

// Built-ins are shared by the inspector, wardrobe reader and motion workers.
// Keep constructors and mutable state out of these declarations.
const knitRegions=Object.freeze(['whole','leg','heel','toe'])
const none=Object.freeze([])

// Preserve the template IDs used by projects from before package support.
export const includedAccessories=accessoryPackage(silver)
export const jewelry=Object.fromEntries(includedAccessories.designs.map(d=>[d.id,d]))
// The tailored NeDO solver samples sewn panel grids and their attached
// trim. Only pass types for which that transfer has been authored.
export const usesPulloverGrid=type=>type==='knitCrew'||type==='hoodie'
export const isPullover=type=>type==='sweater'||usesPulloverGrid(type)
const nightTemplates=nightPresets.filter(({id,type})=>id===type).map(({type,name,slot})=>{
  const coverage=slot==='top'||slot==='base'?'meshTop':slot==='bottom'?'meshShorts':slot==='dress'?'dress':undefined
  const cut=isPullover(type)?{fitted:true}:{stretchFit:true}
  return [type,{name,slot,coverage,surface:'tailored',...cut,fabric:'woven'}]
})
export const templates={
  ...Object.fromEntries(nightTemplates),
  // Project geometry is loaded from wardrobe data, never a library card.
  projectShoes:{name:'Project footwear',slot:'feet',surface:'tailored',stretchFit:true,fabric:'leather',geometry:true},
  projectGarment:{name:'Project garment',surface:'tailored',stretchFit:true,fabric:'woven',geometry:true},
  projectProp:{name:'Project object',slot:'object',surface:'tailored',stretchFit:true,fabric:'woven',geometry:true},
  accessory:{name:'Accessory',surface:'jewelry',fabric:'woven'},
  ...Object.fromEntries(Object.entries(jewelry).map(([key,design])=>[key,{...design,surface:'jewelry',fabric:'woven'}])),
  sandTop:{name:'Sand crop top',fabric:'jersey',surface:'tailored',stretchFit:true,coverage:'meshTop'},
  sandShorts:{name:'Sand track shorts',fabric:'jersey',surface:'tailored',stretchFit:true,coverage:'meshShorts'},
  stocking:{name:'Sheer stockings',fabric:'hosiery',surface:'fitted',side:'both',coverage:'fittedStockings',
    contact:'band',damage:knitRegions},
  ribbon:{name:'Satin ribbon',fabric:'satin',surface:'fitted',side:'left',contact:'band',slide:true},
  skirt:{name:'Flared skirt',fabric:'woven',surface:'loose',color:'#49465a'},
  shirt:{name:'Sleeveless top',fabric:'jersey',surface:'loose',color:'#c0b2a5'},
  dress:{name:'Dress',fabric:'satin',surface:'loose',color:'#703e53'},
  sweater:{name:'Foldover sweater',fabric:'wool',surface:'tailored',fitted:true,coverage:'meshTop'},
  jacket:{name:'Ribbon jacket',fabric:'woven',surface:'tailored',fitted:true,coverage:'meshTop'},
  suntunic:{name:'Sunburst tunic',fabric:'satin',surface:'couture',draped:true,contact:'belt'},
  sunveil:{name:'Ruby veil & mantle',fabric:'satin',surface:'couture',draped:true},
  custom:{name:'New pattern',fabric:'woven',surface:'loose'}
}

export const damageHold=Object.freeze({
  key:'hold',label:'Hold time',type:'number',unit:'s',min:.1,max:10,step:.05,default:1
})

function definition(item){
  if(item&&Object.hasOwn(templates,item.type))return templates[item.type]
}

// Couture owns its cut. Other garments with an authored pattern use the loose solver.
export function surfaceFamily(item){
  const family=definition(item)?.surface
  return item?.pattern&&family!=='couture'?'loose':family
}

const closedShoes=new Set(['boots','buckles','strider','highTops'])
export function underLayer(look,items){
  // Preview frames can reuse the last rendered appearance.
  if(look.hairCover||look.closedFootwear||look.meshTop||look.meshShorts||look.hiddenSkin){
    look={...look}
    delete look.hiddenSkin
    delete look.hairCover
    delete look.closedFootwear
    delete look.meshTop
    delete look.meshShorts
  }
  if(look.clothing===false)return look
  const flags={meshTop:false,meshShorts:false,fittedStockings:false},hidden=[]
  for(const item of items){
    if(!item.visible)continue
    const solid=item.regions?.whole&&Object.values(item.regions).every(r=>r.material?.opacity===1)
    // Skin shows through cloth which lets light pass, so it stays drawn.
    if(item.geometry?.skin?.hidden&&solid&&
      !Object.values(item.regions).some(r=>r.material.opacityMap||isSheer(r.material.shader)))
      hidden.push(item.geometry.skin.hidden)
    if((closedShoes.has(item.type)||item.type==='projectShoes'&&item.geometry?.closed)&&solid)flags.closedFootwear=true
    if(item.type==='beanie')flags.hairCover=item.regions?.whole?.fit
    const template=definition(item)
    // A sewn layer might be an apron, a collar or an entire dress. Only
    // suppress a half of the Studio one-piece when explicitly replaced.
    if(template?.surface==='loose'&&item.pattern||item.type==='projectGarment'){
      if(item.baseCoverage==='top'||item.baseCoverage==='both')flags.meshTop=true
      if(item.baseCoverage==='bottom'||item.baseCoverage==='both')flags.meshShorts=true
    }
    const key=template?.coverage
    if(key==='dress')flags.meshTop=flags.meshShorts=true
    else if(key)flags[key]=true
  }
  if(hidden.length)flags.hiddenSkin=hidden
  else if(!flags.meshTop&&!flags.meshShorts&&!flags.fittedStockings&&!flags.hairCover&&!flags.closedFootwear)return look
  return {...look,...flags,stockings:flags.fittedStockings?0:look.stockings}
}

export function contactRegion(item){
  if(surfaceFamily(item)==='loose')return 'whole'
  const key=definition(item)?.contact
  if(key==='band'&&item.side==='both'&&item.regions?.band?.fit?.highTop)return
  return key
}

export function supportsContact(item,region){
  return !!region&&region===contactRegion(item)
}

export function damageRegions(item){
  return definition(item)?.damage??none
}

// Eligibility describes the cut. Gesture state, visibility, local damage
// switches and open holes are checked by the live tools at the actual hit.
export function supportsTool(item,tool,region='whole'){
  const template=definition(item)
  if(!template||item.regions&&!Object.hasOwn(item.regions,region))return false
  if(template.surface==='jewelry'||(['projectProp','projectShoes'].includes(item.type)&&item.geometry?.rigid))return tool==='select'
  switch(tool){
    case 'select':return true
    // A garment with its own skin follows its joints only.
    case 'pull':case 'pin':return !item.geometry?.skin
    case 'slide':return !!template.slide
    case 'tear':case 'repair':return damageRegions(item).includes(region)
    default:return false
  }
}

// A base and its outer piece can be dressed in either order. Retain hidden
// alternatives and their edits instead of deleting the displaced layers.
const legacySlots={sandTop:'top',sweater:'top',jacket:'top',skirt:'bottom',sandShorts:'bottom'}
export const garmentSlot=type=>templates[type]?.slot??legacySlots[type]
export const isTop=item=>['top','base'].includes(garmentSlot(item.type))
export function conflicts(a,b){
  if(!templates[a]?.slot&&!templates[b]?.slot)return false
  const x=garmentSlot(a),y=garmentSlot(b)
  if(!x||!y||x==='object'||y==='object')return false
  if(x===y)return true
  if(x==='dress'||y==='dress'){
    const other=x==='dress'?y:x
    return other==='top'||other==='bottom'||other==='base'&&![a,b].includes('plaidDress')
  }
  if(x==='base'||y==='base')return (x==='top'||y==='top')&&![a,b].includes('tourTee')
  return false
}

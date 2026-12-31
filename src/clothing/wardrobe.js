// Serializable design state includes explicit bakes. Live test pins and damage belong
// to the preview. A missing wardrobe keeps the original Style project intact.
import {nightDesigns} from './night.js'
import {checkRigidObject,meshRegions,readProjectGeometry} from './project-geometry.js'
import {buttonRegion} from './pattern-buttons.js'
import {normalizeDrape} from './drape.js'
import {createPattern,normalizePattern,validateGathers} from './pattern.js'
import {isTextile,materialFields,normalizeMaterial,shaderDefaults} from './shader-settings.js'
import {garmentTextureRole,rigidShoeMaterial} from './texture-budget.js'
import {normalizeZfab} from './wardrobe-zfab.js'
import {fingers,toes} from '../extremities/controls.js'
import {bandHeightFloor,isBandStack,blankAccessory,readAccessory} from '../content/accessories.js'
import {damageHold,damageRegions,templates,includedAccessories,jewelry,conflicts} from './definitions.js'
import {normalizeDamageBake,wardrobeVersion} from './damage-record.js'
import {storedMap,storedMapIds,wardrobeTextureBudget} from './stored-maps.js'

export {templates}

// Relative stiffness controls for the browser preview. Weight in g/m²,
// thickness in mm. These are starting points, not calibrated textile tests.
function swatch(name,shader,weight,warp,weft,shear,bend,damping,friction,thickness){
  return {name,shader,physical:{weight,warp,weft,shear,bend,damping,friction,thickness,selfCollision:true}}
}
export const fabrics={
  wool:swatch('Chunky wool','wool',410,67,42,32,47,56,65,5),
  woven:swatch('Cotton poplin','woven',140,89,82,40,28,26,44,1.5),
  jersey:swatch('Cotton jersey','jersey',180,65,45,23,14,35,58,1.8),
  denim:swatch('Denim','denim',390,97,92,75,69,43,59,2.5),
  satin:swatch('Silk satin','satin',92,86,78,23,12,22,23,1.1),
  velvet:swatch('Velvet','velvet',300,79,73,53,38,45,74,2.4),
  leather:swatch('Soft leather','leather',560,93,85,77,76,55,64,3),
  lace:swatch('Lace','lace',80,65,59,34,18,31,51,1),
  rib:swatch('Knitted elastic','rib',225,72,48,40,26,43,72,1.4),
  hosiery:swatch('Sheer nylon','hosiery',32,46,31,15,7,24,38,.35),
  silk:swatch('Silk hosiery','silk',50,54,38,18,8,22,27,.45)
}
// One layer of nylon also clears the covered foot detail (up to 0.28 mm).
export const stockingClearance=fabrics.hosiery.physical.thickness
const percent=[0,100]
// Only these properties enter the sewn pattern solver in nedo.garmentInput.
export const patternPhysicalRanges={weight:[10,1200],warp:percent,weft:percent,shear:percent,bend:percent,damping:percent}
const ranges={
  physical:{...patternPhysicalRanges,friction:percent,thickness:[.1,15]},
  fit:{thickness:[.5,4],roundness:percent,bandShadow:percent,clearance:[0,5],ease:[-50,100],length:[25,250],offset:[0,50],stretch:[25,200],height:percent,tilt:[-18,18],scale:[20,220],turn:[-180,180],inclination:[-15,15]},
  contact:{width:[4,80],ratio:[40,150],stiffness:[0,200],depth:[0,15],bulge:percent,grip:percent,recovery:[0,1000]},
  damage:{threshold:[101,500],rate:[.1,50],hold:[damageHold.min,damageHold.max]}
}
const isRecord=v=>v!=null&&typeof v==='object'&&!Array.isArray(v)
const safeName=(value,other)=>typeof value==='string'?value.trim().slice(0,80)||other:other
const safeId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(id)&&!Object.hasOwn(Object.prototype,id)&&id!=='prototype'
const read=(obj,key)=>typeof key==='string'&&isRecord(obj)&&Object.hasOwn(obj,key)?obj[key]:undefined
const newId=()=>crypto.randomUUID()
const sides=['both','left','right']
const maxItems=32
const maxTextures=24e6

// Allow the stocking welt to continue to the upper thigh, keeping
// the original 0–100 scale for existing fits and other garments.
export const maxBandHeight=type=>type==='stocking'?140:100
export const maxIndentation=(type,region)=>
  (type==='skirt'&&region==='whole')||(type==='suntunic'&&region==='belt')?25:15
function numeric(group,key,raw,fallback,type,region,digit){
  if(typeof fallback==='boolean')return typeof raw==='boolean'?raw:fallback
  if(!Number.isFinite(raw))return fallback
  if(group==='fit'&&key==='scale'&&templates[type]?.surface==='jewelry')return Math.min(150,Math.max(40,raw))
  const [min,max]=ranges[group][key]
  const limit=group==='fit'&&key==='height'?maxBandHeight(type):
    group==='contact'&&key==='depth'?maxIndentation(type,region):max
  const floor=group==='fit'&&key==='height'&&templates[type]?.surface==='jewelry'?bandHeightFloor(digit):min
  return Math.min(limit,Math.max(floor,raw))
}
function region(name,fabric,{color,opacity,fit={},contact={},damage={}}={}){
  const f=fabrics[fabric]
  return {
    name,fabric,material:normalizeMaterial({color,opacity},f.shader),physical:{...f.physical},fit,
    contact:{enabled:false,width:25,ratio:88,stiffness:60,depth:2.5,bulge:35,grip:68,recovery:160,...contact},
    damage:{enabled:false,threshold:150,rate:4,...damage}
  }
}
export function setBandDigit(item,digit){
  item.digit=digit
  const fit=item.regions.whole.fit
  fit.height=Math.max(bandHeightFloor(digit),fit.height)
}
function baseRegions(type,design,digit){
  const {fabric,color}=templates[type]
  if(templates[type].geometry){
    const fit=type==='projectGarment'?{}:type==='projectShoes'?{scale:100,ease:0,length:100}:{scale:100,turn:0}
    const whole=region('Whole',fabric,{fit,color:'#3c3230'})
    const regions={whole}
    for(const id of meshRegions(design)){
      const name=id[0].toUpperCase()+id.slice(1)
      const lining=id==='lining',sole=['sole','heel'].includes(id)
      const part=region(name,fabric,{color:lining?'#967b62':sole?'#2b2524':whole.material.color})
      part.material.roughness=sole?.72:lining?.61:.39
      regions[id]=part
    }
    return regions
  }
  if(templates[type].surface==='jewelry'){
    const metal=region('Metal',fabric,{fit:{...design.fit}})
    if(design.digit){
      metal.fit.inclination??=0
      metal.fit.height=Math.max(bandHeightFloor(digit),metal.fit.height)
    }
    if(isBandStack(design))metal.fit.bandShadow??=0
    Object.assign(metal.material,design.finish)
    return {whole:metal}
  }
  if(Object.hasOwn(nightDesigns,type)){
    const {regions}=nightDesigns[type]
    return Object.fromEntries(Object.entries(regions).map(([id,spec])=>{
      const part=region(spec.name,spec.fabric,{color:spec.color,fit:{...spec.fit}})
      if(spec.physical)Object.assign(part.physical,spec.physical)
      part.material=normalizeMaterial(spec.material,part.material)
      return [id,part]
    }))
  }
  if(templates[type].stretchFit){
    const piece=(name,fit={},color=type==='sandTop'?'#d4a57b':'#c99873')=>{
      const r=region(name,'jersey',{fit,color})
      Object.assign(r.material,{roughness:.68,weaveTiling:15.2,weaveContrast:.042,weaveNormalStrength:.34})
      return r
    }
    const snaps=region('Metal snaps','woven',{color:'#cdbba2'})
    Object.assign(snaps.material,{metalness:.87,roughness:.28,weaveContrast:0,weaveNormalStrength:0})
    const base={whole:piece('Whole',{ease:0,offset:3,length:100}),jersey:piece('Body'),
      seams:piece('Seams',{},type==='sandTop'?'#d1a279':'#b88662'),snaps}
    return type==='sandTop'?{...base,sleeves:piece('Sleeves',{length:100,ease:0}),
      cuffs:piece('Cuffs',{length:100}),hem:piece('Neck and hem',{},'#cc9e79')}:
      {...base,waistband:piece('Waistband',{height:50},'#bd8e6a'),binding:piece('Binding',{},'#e7bf9f')}
  }
  if(templates[type].draped){
    const panel=(name,color,roughness=.53,shader='satin',opacity=1,fit={})=>{
      const part=region(name,shader,{color,opacity,fit})
      Object.assign(part.material,{roughness,weaveContrast:.125,weaveTiling:8})
      return part
    }
    const gold=panel('Gold piping','#ffc260',.35,'woven')
    gold.material.metalness=.62
    const jewel=panel('Sunstone','#f09928',.23,'woven')
    jewel.material.metalness=.35
    const whole=panel('Whole','#78192c',.54,'satin',1,{length:100,ease:0})
    if(type==='sunveil')return {whole,
      hood:panel('Head wrap','#691125'),lining:panel('Under scarf','#380d1b',.72,'jersey'),
      veil:panel('Face veil','#601326',.7,'woven',1,{height:50,longWrap:false}),
      mantle:panel('Shoulder drape','#7f152a',.71),
      wrap:panel('Crossed stole','#670e21',.69),
      train:panel('Silk train','#7e0e22',.6,'satin',.95),
      chiffon:panel('Saffron chiffon','#ee7b26',.64,'woven',.31),gold,jewel}
    return {whole,jersey:panel('Long sleeves','#591025',.63,'jersey'),
      shorts:panel('Fitted shorts','#53101f',.64,'jersey'),
      bodice:panel('Bodice','#751026'),belt:panel('Waist cincher','#4c0b1c',.46),
      gore:panel('Flared panels','#83132c'),pleat:panel('Inset folds','#580e23'),
      cascade:panel('Rear flounce','#83132c'),
      facing:panel('Center panel','#671024'),gold,jewel}
  }
  if(type==='sweater'){
    const knit=(name,fit={},settings={})=>{
      const part=region(name,'wool',{fit})
      Object.assign(part.material,settings)
      return part
    }
    return {
      whole:knit('Whole',{ease:0,length:100,offset:14}),
      bodice:knit('Bodice'),
      neckline:knit('Foldover neck',{height:100,tilt:12},{woolGradient:false,woolRepeat:32,woolCourse:6}),
      waistband:knit('Waistband',{},{color:'#606469',woolGradient:false,woolRepeat:32,woolCourse:6}),
      sleeves:knit('Sleeves',{ease:0,length:100},{woolFade:450,woolHemColor:'#50545a'}),
      cuffs:knit('Cuffs',{length:100},{color:'#4b5056',woolGradient:false,woolRepeat:16,woolStripe:true,woolCourse:5})
    }
  }
  if(type==='jacket'){
    const piece=(name,fit={},color='#33333c',cloth='woven')=>{
      const r=region(name,cloth,{color,fit})
      Object.assign(r.material,{roughness:.81,weaveContrast:.145,weaveTiling:7.5})
      return r
    }
    const buttons=piece('Buttons',{},'#8f8a83')
    Object.assign(buttons.material,{metalness:.81,roughness:.32})
    return {
      whole:piece('Whole',{offset:5,ease:0,length:100}),bodice:piece('Bodice'),
      sleeves:piece('Sleeves',{length:100,ease:0}),cuffs:piece('Cuffs',{length:100}),
      collar:piece('Stand collar',{height:100}),lapel:piece('Lapels'),
      bow:piece('Neck bow',{scale:100},'#292830'),backTie:piece('Back tie',{scale:100},'#201f27'),
      trim:piece('Ivory trim',{},'#aea7a4'),seams:piece('Seam binding',{},'#201f25'),buttons
    }
  }
  if(type==='stocking'){
    const damage={enabled:true,threshold:190,hold:damageHold.default}
    return {
      whole:region('Whole',fabric,{fit:{stretch:100,offset:stockingClearance},damage}),
      band:region('Top band','rib',{fit:{height:54,tilt:0,highTop:false},contact:{enabled:true}}),
      leg:region('Leg',fabric,{damage}),
      heel:region('Heel',fabric,{opacity:.87,damage:{...damage,threshold:210}}),
      toe:region('Toe',fabric,{opacity:.93,damage:{...damage,threshold:225}})
    }
  }
  if(type==='ribbon'){
    const dye='#74263b'
    return {
      whole:region('Whole',fabric,{color:dye,fit:{stretch:100,offset:.7}}),
      band:region('Band','rib',{color:dye,fit:{height:72,tilt:0},contact:{enabled:true,width:12}}),
      bow:region('Bow',fabric,{color:dye,fit:{scale:100,turn:0,fan:false}}),
      tails:region('Tails',fabric,{color:dye})
    }
  }
  const contact=type==='skirt'?{enabled:true,ratio:95,stiffness:70}:{}
  return {whole:region('Whole',fabric,{color,fit:{ease:0,length:100,offset:3,autoSize:type!=='custom'},contact})}
}
function panelRegion(whole,name){
  // A new panel takes a copy of the current garment fabric. Fit, waist
  // contact and seam damage are garment properties unless edited separately.
  return {...region(name,whole.fabric),material:{...whole.material},physical:{...whole.physical},
    ...(whole.zfab?{zfab:structuredClone(whole.zfab)}:{})}
}
// Sewn-on buttons are not cut from the garment's cloth.
function buttonsRegion(){
  const r=region('Buttons','woven',{color:'#e9e6de'})
  r.material=normalizeMaterial({...r.material,roughness:.27,weaveNormalStrength:0,weaveContrast:0},r.material)
  return r
}
function normalizeRegion(base,source,maps,type,region,digit){
  if(!isRecord(source))return base
  if(source.zfab!=null)base.zfab=normalizeZfab(source.zfab)
  else delete base.zfab
  const fabric=read(fabrics,source.fabric)
  if(fabric&&source.fabric!==base.fabric){
    base.fabric=source.fabric
    base.physical={...fabric.physical}
    base.material=shaderDefaults(fabric.shader)
  }
  for(const group of Object.keys(ranges)){
    for(const [key,value] of Object.entries(base[group])){
      base[group][key]=numeric(group,key,read(source[group],key),value,type,region,digit)
    }
  }
  if(isRecord(source.material)){
    const material={...source.material}
    for(const [key,val] of Object.entries(material)){
      if(typeof val!=='string'||!val.startsWith('@map:'))continue
      const id=val.slice(5)
      if(!/^\d+$/.test(id)||!Array.isArray(maps)||!Object.hasOwn(maps,id))throw Error('Missing garment texture.')
      material[key]=maps[id]
    }
    base.material=normalizeMaterial(material,base.material)
    // Older woven garments stored a sheen value even though this shader
    // has no sheen control. Preserve it on file round trips.
    if(base.material.shader==='woven'&&Number.isFinite(material.specularStrength))
      base.material.specularStrength=Math.min(2,Math.max(0,material.specularStrength))
  }
  return base
}
export function createWardrobe(){
  return {version:1,items:[],selected:null}
}
function copyDamage(item,{damageProfile,damageBake}){
  if(damageProfile===undefined&&damageBake===undefined)return
  if(!damageRegions(item).length)throw Error('This garment does not support knit damage.')
  if(damageProfile!==undefined){
    if(damageProfile!=='classic'&&damageProfile!=='staged')throw Error('Unsupported damage profile.')
    item.damageProfile=damageProfile
  }
  if(damageBake!==undefined)item.damageBake=normalizeDamageBake(damageBake)
}
export function setBaseCoverage(item,value){
  if(!item.pattern&&item.type!=='projectGarment'||!['none','top','bottom','both'].includes(value))throw Error('Invalid garment base coverage.')
  // Keep legacy archives unchanged and make clearing the override reversible.
  if(value==='none')delete item.baseCoverage
  else item.baseCoverage=value
}
// The look of the author of a garment with its own skin, which Reset returns
// to. It names stored maps only, so that no embedded image passes by the
// texture table.
function readAuthor(source){
  if(!isRecord(source)||!isRecord(source.material))return
  const material=normalizeMaterial(source.material)
  for(const {type,key} of materialFields(material.shader,material.knitVersion)){
    if(type==='texture'&&!storedMap(key,material[key]))material[key]=''
  }
  const {baseCoverage}=source
  return {material,...['top','bottom','both'].includes(baseCoverage)&&{baseCoverage}}
}
function buildGarment(type,options,maps){
  if(!read(templates,type))throw Error('Unknown garment type.')
  const template=templates[type]
  let accessory
  if(template.surface==='jewelry'){
    // Only the original IDs predate embedded recipes.
    const legacy=read(jewelry,type)
    accessory=readAccessory(options.accessory??(legacy&&{
      packageId:includedAccessories.id,version:includedAccessories.version,design:legacy
    }))
  }
  const geometry=template.geometry?readProjectGeometry(type,options.geometry):null
  const defaults=accessory?.design??template
  const digit=defaults.digit&&(fingers.includes(options.digit)||toes.includes(options.digit)?options.digit:defaults.digit)
  const item={
    id:safeId(options.id)?options.id:newId(),type,name:safeName(options.name,defaults.name),
    visible:options.visible!==false,side:sides.includes(options.side)?options.side:defaults.side||'both',
    region:template.surface==='fitted'?'band':'whole',regions:baseRegions(type,geometry??accessory?.design,digit)
  }
  if(geometry)item.geometry=geometry
  if(accessory)item.accessory=accessory
  if(digit)item.digit=digit
  if(safeId(options.preset))item.preset=options.preset
  if(type==='stocking'){
    if(options.fitVersion!=null&&![1,2].includes(options.fitVersion))throw Error('Unsupported stocking fit version.')
    item.fitVersion=2
  }
  copyDamage(item,options)
  for(const [key,base] of Object.entries(item.regions)){
    // Older flounces shared the dye and opacity of the flared panels.
    // Retain any edits to that fabric when opening a previous cut.
    const source=read(options.regions,key)??(type==='suntunic'&&key==='cascade'?read(options.regions,'gore'):null)
    normalizeRegion(base,source,maps,type,key,item.digit)
    if(!damageRegions(item).includes(key))base.damage.enabled=false
  }
  if(!accessory&&!template.side&&!template.stretchFit&&options.drape!=null)item.drape=normalizeDrape(options.drape)
  if(template.surface==='loose'){
    item.pattern=options.pattern==null?createPattern(type):normalizePattern(options.pattern,type,true)
    if(item.pattern.kind!==type)throw Error('Pattern does not match its garment type.')
    syncRegions(item)
    for(const key of Object.keys(item.regions))if(key!=='whole')normalizeRegion(item.regions[key],read(options.regions,key),maps)
  }
  if(geometry?.skin){
    const author=readAuthor(options.author)
    if(author)item.author=author
  }
  if(options.baseCoverage!==undefined)setBaseCoverage(item,options.baseCoverage)
  if(typeof options.region==='string'&&Object.hasOwn(item.regions,options.region))item.region=options.region
  return item
}
export function createGarment(type,options={}){
  if(type==='accessory'&&options.accessory===undefined)options={...options,accessory:blankAccessory()}
  return buildGarment(type,options)
}
export function syncRegions(item){
  if(!item.pattern)return item
  const {whole}=item.regions
  const next={whole}
  for(const panel of item.pattern.panels){
    const key=panel.id
    if(typeof key!=='string'||!key.length||key.length>80||key in Object.prototype||key==='prototype'||Object.hasOwn(next,key))throw Error('Invalid or duplicate garment panel.')
    const name=safeName(panel.name,key)
    const r=read(item.regions,key)??panelRegion(whole,name)
    r.name=name
    next[key]=r
  }
  if(item.pattern.buttons?.length)next[buttonRegion]=read(item.regions,buttonRegion)??buttonsRegion()
  item.regions=next
  if(!Object.hasOwn(next,item.region))item.region='whole'
  return item
}
export function selectedGarment(wardrobe){
  return wardrobe?.items.find(item=>item.id===wardrobe.selected)??wardrobe?.items[0]??null
}
function insert(wardrobe,item,index){
  if(wardrobe.items.length>=maxItems)throw Error('An outfit supports up to '+maxItems+' garments.')
  if(wardrobe.items.some(g=>g.id===item.id))throw Error('Duplicate garment ID.')
  wardrobe.items.splice(index,0,item)
  wardrobe.selected=item.id
  return item
}
// Items are stored from outermost to innermost, as shown in the inspector.
export function addGarment(wardrobe,type,options={}){
  const item=createGarment(type,options)
  if(type==='projectProp')checkRigidObject(item)
  const added=insert(wardrobe,item,0)
  if(added.geometry&&added.visible){
    for(const other of wardrobe.items)if(other!==added&&conflicts(added.type,other.type))other.visible=false
  }
  return added
}
function indexOf(wardrobe,id){
  const i=wardrobe.items.findIndex(item=>item.id===id)
  if(i<0)throw Error('Select a garment first.')
  return i
}
export function removeGarment(wardrobe,id=wardrobe.selected){
  const i=indexOf(wardrobe,id)
  const [removed]=wardrobe.items.splice(i,1)
  if(id===wardrobe.selected)wardrobe.selected=wardrobe.items[i]?.id??wardrobe.items.at(-1)?.id??null
  return removed
}
export function moveGarment(wardrobe,id,index){
  const i=indexOf(wardrobe,id)
  const [item]=wardrobe.items.splice(i,1)
  wardrobe.items.splice(Math.max(0,Math.min(index,wardrobe.items.length)),0,item)
  return item
}
export function duplicateGarment(wardrobe,id=wardrobe.selected){
  const i=indexOf(wardrobe,id)
  const item=structuredClone(wardrobe.items[i])
  item.id=newId()
  item.name=item.name.slice(0,75)+' copy'
  return insert(wardrobe,item,i)
}
export function resetGarment(wardrobe,id=wardrobe.selected){
  const i=indexOf(wardrobe,id),{type,name,side,digit,visible,accessory,geometry}=wardrobe.items[i]
  return wardrobe.items[i]=createGarment(type,{id,name,side,digit,visible,accessory,geometry})
}
function defaultRegions(item){
  const defaults=baseRegions(item.type,item.geometry??item.accessory?.design,item.digit)
  // A legacy stocking can be upgraded even if it predates named presets.
  for(const [key,region] of Object.entries(defaults)){
    const knitVersion=item.regions[key]?.material.knitVersion
    if(knitVersion!==undefined&&region.material.shader==='hosiery')
      region.material=normalizeMaterial({...region.material,knitVersion})
  }
  if(item.author)for(const region of Object.values(defaults))region.material={...item.author.material}
  return defaults
}
export function defaultRegion(item,key=item.region){
  if(!Object.hasOwn(item.regions,key))throw Error('Select a garment region first.')
  const defaults=defaultRegions(item)
  if(key===buttonRegion&&item.pattern?.buttons?.length)return buttonsRegion()
  return read(defaults,key)??panelRegion(defaults.whole,item.regions[key].name)
}
export function resetRegion(item,key=item.region,defaults){
  if(key==='whole'){
    delete item.baseCoverage
    if(item.author?.baseCoverage)item.baseCoverage=item.author.baseCoverage
    item.regions=defaults??defaultRegions(item)
    syncRegions(item)
  }else item.regions[key]=defaults?.[key]??defaultRegion(item,key)
  return item.regions[key]
}
// Reapplying a fabric or shader resets that finish but keeps its optical
// version. A different finish starts from its own defaults.
function newFinish(current,shader){
  const knitVersion=shader===current.shader?current.knitVersion:undefined
  const next={shader,color:current.color,knitVersion}
  if(isTextile(shader)||isTextile(current.shader)){
    for(const {type,key} of materialFields(current.shader,current.knitVersion)){
      if(type==='texture'||key==='rotation'||key==='mapScale'||key==='weaveTiling')next[key]=current[key]
    }
  }
  return normalizeMaterial(next,current.shader)
}
export function applyFabric(target,id){
  const preset=read(fabrics,id)
  if(!preset)throw Error('Unknown fabric preset.')
  delete target.zfab
  target.fabric=id
  target.physical={...preset.physical}
  target.material=newFinish(target.material,preset.shader)
  return target
}
export function affected(item,key,all){
  if(!Object.hasOwn(item.regions,key))throw Error('Select a garment region first.')
  if(key!=='whole'||!all)return [item.regions[key]]
  // A new cloth or dye for the garment must not turn its buttons to fabric.
  return Object.entries(item.regions).filter(([k])=>k!==buttonRegion||!item.pattern?.buttons?.length).map(([,r])=>r)
}
export function setFabric(item,key,id){
  for(const target of affected(item,key,true))applyFabric(target,id)
  return item.regions[key]
}
export function editRegion(item,key,group,property,value){
  // Whole-garment surface edits change the requested property, preserving
  // local overrides on other fields and the elastic settings on each edge.
  if(group!=='material'&&!Object.hasOwn(ranges,group))throw Error('Unknown garment setting.')
  let targets=affected(item,key,group==='material'||group==='physical')
  if(group==='damage'){
    const keys=damageRegions(item)
    if(!keys.includes(key))return item.regions[key]
    if(key==='whole')targets=keys.map(k=>item.regions[k])
  }
  for(const target of targets){
    const settings=target[group]
    if(!Object.hasOwn(settings,property))continue
    if(group==='material'){
      if(property==='shader')target.material=newFinish(settings,value)
      else settings[property]=normalizeMaterial({knitVersion:settings.knitVersion,[property]:value},
        {shader:settings.shader,[property]:settings[property]})[property]
    }else settings[property]=numeric(group,property,value,settings[property],item.type,key,item.digit)
  }
  return item.regions[key]
}

// Stored maps live outside wardrobe.json. Limit their count in addition
// to checking the encoded bytes and the shared decoded texture budget.
function checkStored(items){
  for(const item of items){
    const {length}=storedMapIds([item])
    if(length&&!item.geometry?.skin)throw Error('Only a garment with its own skin weights can use stored maps.')
    if(length>4)throw Error('Use up to 4 stored maps on one garment.')
  }
  if(storedMapIds(items).length>12)throw Error('Use up to 12 stored garment maps in one project.')
}

// Opacity, cutout and finish changes can allocate an extra copy of the
// same image. Probe only those fields on detached regions before a live
// edit. A slider tick within the same role need not repack the wardrobe.
export function checkTextureRoleEdit(wardrobe,item,change){
  if(!Object.values(item.regions).some(r=>r.material.opacityMap))return
  const regions={}
  for(const [key,r] of Object.entries(item.regions))regions[key]={...r,material:{...r.material}}
  const staged={...item,regions}
  change(staged)
  for(const [key,{material}] of Object.entries(regions)){
    if(!material.opacityMap)continue
    const shoe=rigidShoeMaterial(item.type,key)
    const role=m=>garmentTextureRole('opacityMap',m,shoe)
    if(role(material)!==role(item.regions[key].material)){
      packWardrobe({...wardrobe,items:wardrobe.items.map(i=>i===item?staged:i)})
      return
    }
  }
}

// In the archive, store each image once even if panels share a print.
// Runtime state stays plain and independently editable by the region inspector.
function textureTable(){
  const indices=new Map(),maps=[]
  let size=0
  function intern(uri){
    if(indices.has(uri))return indices.get(uri)
    size+=uri.length
    if(size>maxTextures)throw Error('Garment textures exceed the project budget.')
    const ref='@map:'+maps.length
    indices.set(uri,ref)
    maps.push(uri)
    return ref
  }
  return {maps,intern}
}
export function packWardrobe(wardrobe){
  if(wardrobe==null)return undefined
  checkStored(wardrobe.items)
  const {maps,intern}=textureTable(),decoded=wardrobeTextureBudget()
  const items=wardrobe.items.map(item=>{
    if(item.author)decoded.material(item.author.material)
    // Check gather density on hidden layers too, without rebuilding a mesh.
    if(item.pattern)validateGathers(item.pattern)
    const regions={}
    for(const [key,region] of Object.entries(item.regions)){
      const material={...region.material}
      decoded.material(material,{type:item.type,region:key})
      for(const [id,val] of Object.entries(material)){
        if(typeof val==='string'&&val.startsWith('data:image/'))material[id]=intern(val)
      }
      regions[key]={...region,material}
    }
    const packed={...item,regions}
    if(item.baseCoverage!==undefined)setBaseCoverage(packed,item.baseCoverage)
    copyDamage(packed,item)
    return packed
  })
  return {version:wardrobeVersion(items),items,selected:wardrobe.selected,...(maps.length?{maps}:{})}
}
export function normalizeWardrobe(input){
  if(input==null)return undefined
  if(!isRecord(input)||![1,2,3].includes(input.version)||!Array.isArray(input.items)||input.items.length>maxItems)throw Error('Invalid wardrobe or unsupported wardrobe version.')
  const {intern}=textureTable(),decoded=wardrobeTextureBudget()
  if(input.maps!==undefined){
    if(!Array.isArray(input.maps))throw Error('Invalid garment texture table.')
    for(const uri of input.maps){
      if(typeof uri!=='string'||!uri.startsWith('data:image/'))throw Error('Invalid garment texture.')
      intern(uri)
      decoded.check(uri)
    }
  }
  const result=createWardrobe()
  const ids=new Set()
  for(const item of input.items){
    if(!isRecord(item)||!safeId(item.id)||ids.has(item.id))throw Error('Invalid or duplicate garment ID.')
    ids.add(item.id)
    const garment=buildGarment(item.type,item,input.maps)
    if(garment.author)decoded.material(garment.author.material)
    // Older stockings used twice the nylon thickness as their default.
    // Upgrade only that preset. A later explicit 0.7 mm edit must round-trip.
    const whole=garment.regions.whole
    if(item.type==='stocking'&&item.fitVersion==null&&whole.fabric==='hosiery'&&whole.fit.offset===.7)
      whole.fit.offset=stockingClearance
    for(const [region,r] of Object.entries(garment.regions)){
      decoded.material(r.material,{type:garment.type,region})
      for(const value of Object.values(r.material)){
        if(typeof value==='string'&&value.startsWith('data:image/'))intern(value)
      }
    }
    result.items.push(garment)
  }
  checkStored(result.items)
  result.selected=ids.has(input.selected)?input.selected:result.items[0]?.id??null
  return result
}

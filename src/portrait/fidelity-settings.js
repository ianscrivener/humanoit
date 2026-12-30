// Keep old projects sparse. Defaults are applied on read, so switching off
// preserves the artist's settings without changing the legacy groom.
function range(group,id,label,value,min=0,max=100,step=1,unit='%'){
  return {group,id,label,type:'range',default:value,min,max,step,unit}
}
function flag(group,id,label,value){
  return {group,id,label,type:'boolean',default:value}
}
function choice(group,id,label,options,value=options[0]){
  return {group,id,label,type:'choice',default:value,options}
}
function color(group,id,label,value){
  return {group,id,label,type:'color',default:value}
}

const regions=[
  ['brow','Eyebrows',6,20,.075,75],
  ['beard','Beard',1,60,.09,0],
  ['mustache','Mustache',-1,30,.09,0],
  ['fuzz','Peach fuzz',.8,4,.022,75]
]
// Keep the same finish when an artist or the photo solver unlinks a mustache.
export const fiberPigmentFields=['Color','Gray','GrayBrightness','Melanin','Redness','DyeColor','Dye']
export const fiberFinishFields=[...fiberPigmentFields,'Roughness']
export const beardZones=['Sideburn','Jaw','Neck']
const localCut=beardZones.flatMap(zone=>[
  range('Beard','beard'+zone+'Density',zone+' density',-1,-1),
  range('Beard','beard'+zone+'LengthMm',zone+' length',-1,-1,60,.1,'mm'),
  range('Beard','beard'+zone+'Direction',zone+' direction',0,-90,90,1,'°'),
  range('Beard','beard'+zone+'Swirl',zone+' swirl',0,-100)
])
export const fidelityControls=[
  flag('Face','faceFidelity','Face fidelity',false),
  flag('Skin','skinMotion','Expression detail',true),
  flag('Skin','skinMotionProcedural','Procedural expression detail',true),
  range('Skin','skinMotionColor','Expression color',100,0,200),
  range('Skin','skinMotionRelief','Expression relief',100,0,200),
  choice('Facial hair','fiberQuality','Detail',['auto','low','high']),
  choice('Facial hair','fiberDebug','Inspect',['off','roots','direction','density','visibility']),
  range('Facial hair','fiberSeed','Groom seed',0,0,65535,1,''),
  choice('Output','fiberOutput','Facial hair',['strands','bake','both','none','hybrid']),
  choice('Output','fiberBakeGroup','Hair group',['all','beard','mustache','vellus','brows','lashes']),
  choice('Output','fiberBakeMode','Projection',['both','exterior','interior']),
  range('Output','fiberBakeReachMm','Projection reach',3,.1,12,.1,'mm'),
  range('Output','fiberBakePadding','Padding',4,0,32,1,'px'),
  range('Output','fiberRootPixels','Root size',2,1,16,1,'px'),
  choice('Output','fiberRootSize','Root map',[512,1024,2048,4096],1024),
  ...localCut,
  range('Beard','beardStubbleShade','Five o’clock shadow',45),
  color('Mustache','mustacheColor','Mustache color','#392322'),
  range('Mustache','mustacheCenterFill','Center fill',0),
  flag('Mustache','mustacheLinked','Use beard color and finish',true),
  color('Peach fuzz','fuzzColor','Fuzz color','#d7b79c'),
  range('Peach fuzz','fuzzDensity','Density',25),
  ...regions.flatMap(([id,group,length,max,diameter,taper])=>[
    range(group,id+'LengthMm','Length',length,length<0?-1:0,max,.1,'mm'),
    range(group,id+'DiameterMm','Diameter',diameter,.005,.25,.001,'mm'),
    range(group,id+'Taper','Tip taper',taper),
    range(group,id+'Variation','Variation',25),
    range(group,id+'Curl','Curl',15),
    range(group,id+'Lift','Lift',20),
    range(group,id+'Direction','Direction',0,-90,90,1,'°'),
    range(group,id+'RootShadow','Root shadow',40),
    range(group,id+'Gray','White hairs',0),
    range(group,id+'GrayBrightness','Gray hair brightness',50),
    range(group,id+'Roughness','Roughness',48),
    range(group,id+'Melanin','Melanin',0),
    range(group,id+'Redness','Red pigment',0),
    color(group,id+'DyeColor','Dye color','#743b25'),
    range(group,id+'Dye','Dye strength',0)
  ])
]
export const fidelityDefaults=Object.fromEntries(fidelityControls.map(c=>[c.id,c.default]))
export const fidelityKeys=[...Object.keys(fidelityDefaults),'faceGroom','faceGroomPhoto','fiberRecipe']

function valid(c,v){
  if(c.type==='range'){
    if(c.min===-1&&v<0)return v===-1
    if(c.id==='fiberSeed'&&!Number.isInteger(v))return false
    return Number.isFinite(v)&&v>=c.min&&v<=c.max&&(c.unit!=='px'||Number.isInteger(v))
  }
  if(c.type==='choice')return c.options.includes(v)
  if(c.type==='color')return typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)
  return typeof v==='boolean'
}

export function fidelitySettings(look={}){
  const values={}
  for(const c of fidelityControls){
    const v=look[c.id]
    values[c.id]=v!==undefined&&valid(c,v)?v:c.default
  }
  return values
}

export function validateFidelity(look){
  for(const c of fidelityControls)if(Object.hasOwn(look,c.id)&&!valid(c,look[c.id]))
    throw Error('Invalid face setting: '+c.id)
}

// Only change the lower-face cut. A trim keeps the same shade, follicles,
// artist brushwork, upper face and fuzz.
const trim={...Object.fromEntries(localCut.map(c=>[c.id,c.default])),
  beardCheeks:80,beardChin:100,beardSoulPatchDensity:-1,beardMustache:85,
  beardMustacheDensity:-1,mustacheCenterFill:0,mustacheLengthMm:-1,beardTaper:0,mustacheTaper:0}
export const beardPresets={
  Bare:{...trim,beardDensity:0,beardLengthMm:0},
  Shaved:{...trim,beardDensity:85,beardLengthMm:0},
  Stubble:{...trim,beardDensity:85,beardLengthMm:1.2},
  Short:{...trim,beardDensity:95,beardLengthMm:8,mustacheLengthMm:5,beardTaper:35},
  Goatee:{...trim,beardDensity:98,beardLengthMm:13,beardCheeks:0,mustacheLengthMm:6},
  Mustache:{...trim,beardDensity:0,beardLengthMm:0,beardMustacheDensity:95,mustacheLengthMm:8}
}

export const browPresets={
  Fine:{browDensity:52,browLengthMm:4,browDiameterMm:.053,browLift:18,browDirection:0,browVariation:22,browTaper:91},
  Natural:{browDensity:68,browLengthMm:6,browDiameterMm:.075,browLift:23,browDirection:0,browVariation:33,browTaper:86},
  Brushed:{browDensity:86,browLengthMm:8,browDiameterMm:.081,browLift:30,browDirection:16,browVariation:36,browTaper:80}
}
export const fuzzPresets={
  None:{fuzzDensity:0,fuzzLengthMm:.8,fuzzDiameterMm:.022},
  Fine:{fuzzDensity:25,fuzzLengthMm:.8,fuzzDiameterMm:.022},
  Plush:{fuzzDensity:72,fuzzLengthMm:1.7,fuzzDiameterMm:.032}
}

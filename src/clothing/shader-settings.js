// These are preview materials. Their controls have no effect on the mechanical
// fabric, its rest length, or its contacts.
import {storedMap} from './stored-maps.js'

const presets={
  hosiery:['Sheer knit','#241f2b',.78,.64],
  silk:['Silk hosiery','#4d414a',.7,.53],
  woven:['Plain weave','#787687',1,.79],
  jersey:['Jersey','#534962',1,.83],
  rib:['Rib knit','#24202c',1,.69],
  satin:['Satin','#795165',1,.4],
  denim:['Denim','#344962',1,.87],
  velvet:['Velvet','#43223b',1,.94],
  leather:['Leather','#4b332b',1,.54],
  lace:['Lace','#342536',.93,.72],
  wool:['Chunky wool','#c5c6c7',1,.94],
  fineWoven:['Fine luminous weave','#167a7b',1,.66],
  brushedKnit:['Brushed knit','#947365',1,.91],
  washedTwill:['Washed twill','#466482',1,.79]
}
// Optical properties only. A pattern can keep its existing mechanical
// fabric, dye and maps while changing the structure of the exposed yarn.
const textiles={
  fineWoven:{pitch:.31,relief:.36,contrast:.13,variation:.18,sheen:.72,nap:.14},
  brushedKnit:{pitch:1.65,relief:.68,contrast:.26,variation:.26,sheen:.11,nap:.86},
  washedTwill:{pitch:.62,relief:.56,contrast:.31,variation:.53,sheen:.16,nap:.21}
}
export const isTextile=shader=>Object.hasOwn(textiles,shader)
// Fabrics drawn so that light passes, whatever their opacity says.
export const isSheer=shader=>['hosiery','silk','lace'].includes(shader)
export const shaderOptions=Object.entries(presets).map(([key,[label]])=>[key,label])
const num=(key,label,value,max=1,step=.001,min=0,unit='')=>({key,label,default:value,min,max,step,type:'number',unit})
const color=(key,label,value)=>({key,label,type:'color',default:value})
const bool=(key,label,value)=>({key,label,type:'boolean',default:value})
const tex=(key,label)=>({key,label,type:'texture',default:''})
const group=(name,...fields)=>({group:name,fields})
const fibers=group('Fiber highlights',
  num('specularStrength','Fiber sheen',.55,2),
  color('primaryTint','Primary tint','#fff5ed'),
  num('primarySmoothness','Primary smoothness',.445),
  num('primaryShift','Primary shift',.89,1,.001,-1),
  bool('secondaryLobe','Secondary highlight',true),
  color('secondaryTint','Secondary tint','#c9d2ed'),
  num('secondarySmoothness','Secondary smoothness',.967),
  num('secondaryShift','Secondary shift',-.135,1,.001,-1),
  bool('strandTangent','Across grain',true))
const rim=group('Rim & transmission',
  color('rimColor','Rim tint','#b6b1bb'),
  num('rimPower','Rim power',2,10,.01,.1),
  num('rimTransmission','Rim transmission',.35,5),
  num('rimNoiseTiling','Noise repeats',10,80,.1,.1),
  tex('rimNoise','Rim noise'))
const pearl=group('Pearl & glints',
  num('pearlStrength','Pearl strength',.387),
  num('pearlGrainScale','Grain scale',572,1800,1,1),
  num('pearlRandomness','Randomness',.435),
  num('pearlSpecularStrength','Specular strength',.64,2),
  num('pearlEdgeStrength','Edge strength',.128,2),
  num('pearlEdgeStart','Edge start',0),
  num('pearlEdgeWidthPower','Edge power',.54,5,.01,.01),
  num('pearlPullEdgeWidth','Pull edge width',.0122,.08,.0001,.0001,'m'),
  num('pearlGlintStrength','Glint strength',.85,3),
  num('pearlGlintDensity','Glint density',.117))
const coverage=group('Matte coverage',
  num('frostBodyCoverage','Body coverage',.829),
  num('frostFootCoverage','Foot coverage',.889),
  num('frostClearAtStretch','Clear on stretch',1),
  num('frostMatteSmoothness','Matte smoothness',.837),
  num('frostBoundaryStrength','Boundary strength',1,2),
  num('frostBoundaryWidth','Boundary width',5.9,20,.1,.1,'px'),
  tex('footMask','Foot mask'))
const thinning=num('thinningStretch','Stretch for thinning',25,200,1,2,'%')
const knitCoverageControls=group(coverage.group,...coverage.fields.map(f=>f.key==='frostClearAtStretch'?thinning:f))
const detail=group('Detail & emission',
  num('detailTiling','Detail repeats',11,80,.1,.1),
  tex('detailNormal','Detail normal'),
  num('detailNormalPower','Normal power',.2,2),
  tex('detailOcclusion','Detail occlusion'),
  num('detailOcclusionPower','Occlusion power',1),
  bool('twoSided','Both faces',true),
  num('emissionTiling','Emission repeats',4,80,.1,.1),
  color('emissionColor','Emission tint','#fff1dd'),
  num('emissionPower','Emission power',1,5),
  tex('emissionMap','Emission'))
function sections(id){
  const [,tint,opacity,roughness]=presets[id]
  const textile=textiles[id]
  const knit=['hosiery','silk','jersey','rib'].includes(id)
  const gloss=['silk','satin','velvet'].includes(id)
  const body=group('Surface',
    color('color','Dye',tint),num('opacity','Opacity',opacity),
    num('roughness','Roughness',roughness),num('metalness','Metalness',0),
    num('rotation','Grain rotation',0,180,1,-180,'°'))
  const weave=group('Weave',
    num('normalStrength','Normal strength',1,3),
    ...(textile?[num('yarnPitch',id==='brushedKnit'?'Stitch width':'Thread spacing',textile.pitch,5,.01,.08,'mm')]:[]),
    num('weaveTiling',textile?'Weave map repeats':'Tile count',id==='rib'?4:12,80,.1,.1),
    num('weaveNormalStrength','Weave relief',textile?.relief??.845,3),
    num('weaveContrast','Weave contrast',textile?.contrast??(id==='wool'?.88:knit?.025:.09)),
    tex('weaveNormalMap','Weave normal'))
  const strain=group('Stretch & folds',
    bool('tensionMode','Follow stretch',true),
    num('wrinkleStrength','Wrinkle strength',9,25,.1),
    num('tensionNormalBoost','Tension boost',1.5,5,.01),
    tex('baseWrinkleMap','Rest wrinkle normal'),tex('wrinkleMap','Fold normal'))
  const maps=group('Texture maps',num('mapScale','Repeats per meter',4,80,.1,.1),
    tex('colorMap','Base color'),tex('normalMap','Surface normal'),
    tex('roughnessMap','Roughness'),tex('opacityMap','Opacity'),bool('opacityCutout','Opaque cutout mask',false),tex('occlusionMap','Ambient occlusion'))
  const result=[body,weave,strain]
  if(textile)result.splice(2,0,group('Textile finish',
    num('dyeVariation',id==='washedTwill'?'Wash variation':'Dye variation',textile.variation),
    num('specularStrength','Fiber sheen',textile.sheen,2),
    num('fiberNap','Surface fuzz',textile.nap)))
  if(id==='wool')result.push(
    group('Wool yarn',
      num('woolRepeat','Rib spacing',64,180,1,10,'mm'),
      num('woolCourse','Stitch height',8,24,.1,1,'mm'),
      num('woolFuzz','Fiber fuzz',.75,2),
      num('woolHeather','Heather',.45,1)),
    group('Yarn dye',
      bool('woolGradient','Gradient from hem',true),
      color('woolHemColor','Lower dye','#606469'),
      num('woolFade','Fade length',152,1000,1,1,'mm'),
      bool('woolStripe','Contrast stripe',false),
      color('woolStripeColor','Stripe dye','#eae6e0'),
      num('woolStripeOffset','Stripe center',24,300,.5,0,'mm'),
      num('woolStripeWidth','Stripe width',14,100,.5,1,'mm')))
  if(id==='woven')result.push(group('Hem trim',
    bool('stripedHem','Double stripe',false),color('stripeColor','Thread color','#e5e1d8'),
    num('stripeOffset','Hem offset',5,80,.5,0,'mm'),num('stripeWidth','Stripe width',8,40,.5,.5,'mm'),
    num('stripeGap','Gap',4,40,.5,0,'mm')))
  if(id==='hosiery')result.push(coverage,pearl)
  if(id==='lace')result.push(group('Openwork',num('laceScale','Repeats per meter',45,160,.5,5),num('laceDensity','Lace density',.5)))
  if(id==='silk')result.push(detail)
  if(gloss||id==='hosiery')result.push(fibers,rim)
  return [...result,maps]
}
const schema=new Map(shaderOptions.map(([id])=>[id,sections(id)]))
const fields=new Map(Array.from(schema,([id,groups])=>[id,groups.flatMap(g=>g.fields)]))
const defaults=new Map(Array.from(fields,([id,list])=>[id,{shader:id,...Object.fromEntries(list.map(f=>[f.key,f.default]))}]))
const knitControls=schema.get('hosiery').map(g=>g===coverage?knitCoverageControls:g)
const knitFields=[...fields.get('hosiery'),thinning]
// Store both parameters on upgraded materials for undo. Show only the
// control that corresponds to the selected response.
export function materialFields(shader,knitVersion){
  return shader==='hosiery'&&knitVersion===2?knitFields:fields.get(shader)
}
export function stockingFoldSlot(type,region,shader){
  return type==='stocking'&&region!=='band'&&(shader==='hosiery'||shader==='silk')
}

export function materialControls(shader,knitVersion){
  if(shader==='hosiery'&&knitVersion===2)return knitControls
  return schema.get(shader)||schema.get('woven')
}
export function shaderDefaults(shader){return {...(defaults.get(shader)||defaults.get('woven'))}}
function valid(field,value){
  if(field.type==='texture'&&storedMap(field.key,value))return true
  switch(field.type){
    case 'color':return typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)
    case 'number':return Number.isFinite(value)
    case 'boolean':return typeof value==='boolean'
    case 'texture':return typeof value==='string'&&(value===''||(value.length<=24e6&&/^data:image\/(?:png|webp|jpeg);base64,[a-zA-Z0-9+/]+={0,2}$/.test(value)))
  }
}
export function normalizeMaterial(input,fallback='woven'){
  const preset=typeof fallback==='string'?fallback:fallback?.shader
  const id=schema.has(input?.shader)?input.shader:schema.has(preset)?preset:'woven'
  const out=shaderDefaults(id)
  // The absence of a version identifies saved legacy materials, even when
  // a new garment supplies the appearance fallback for missing fields.
  if(input?.knitVersion!==undefined){
    const {knitVersion}=input
    if(knitVersion!==1&&knitVersion!==2)throw new RangeError('Unsupported knit version')
    if(id==='hosiery'){
      out.knitVersion=knitVersion
      if(knitVersion===2)out.thinningStretch=thinning.default
    }
  }
  for(const field of materialFields(id,out.knitVersion)){
    const {key,min,max}=field
    let value=input?.[key]
    if(!valid(field,value)){
      if(id!==preset||!valid(field,fallback?.[key]))continue
      value=fallback[key]
    }
    out[key]=field.type==='number'?Math.max(min,Math.min(max,value)):value
  }
  return out
}

// Relaxed yarn coverage before maps, opacity, damage and angle. Keep in
// sync with the fragment shader. The threshold in percent marks half the
// possible thinning on the leg. Reinforced foot yarn opens more slowly.
export function knitCoverage(coverage,foot,stretchPct,extension,compression,footCoverage=coverage){
  const ratio=.5*extension/(stretchPct*.01),t=Math.min(1,ratio)
  const shoulder=.12,u=Math.min(1,Math.min(t,1-t)/shoulder)
  const side=shoulder*u*u*u*(1-.5*u)/(1-shoulder)
  const clear=t<shoulder?side:t>1-shoulder?1-side:(t-.5*shoulder)/(1-shoulder)
  const x=Math.max(0,Math.min(1,(coverage-.45)/.31))
  const dense=x*x*(3-2*x)
  const leg=coverage*(1-clear*(1-dense)-.28*t*t*(3-2*t)*dense)
  const reinforced=footCoverage*2**(-.4*ratio)
  return Math.min(1,(leg*(1-foot)+reinforced*foot)*(1+.3*Math.min(1,compression/.22)))
}

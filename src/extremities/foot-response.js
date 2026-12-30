// Percentages are stored per side alongside toe gestures. Unlike a pose,
// these describe how the foot responds and survive a change of keyframe.
const pads='Plantar response',spring='Toe springs',individual='Individual springs'
export const responseControls=[
  [pads,'padResponse','Pressure deformation',0,100],
  [pads,'heelSoftness','Heel softness'],
  [pads,'ballSoftness','Ball softness'],
  [pads,'tipSoftness','Toe pad softness'],
  [pads,'padSpread','Sideways bulge'],
  [pads,'padRecovery','Recovery'],
  [pads,'soleFriction','Floor friction'],
  ['Lower leg','calfDefinition','Calf contours',0,100],
  ['Lower leg','shinMuscles','Shin muscles',0,100],
  ['Lower leg','achillesTransition','Achilles transition',0,100],
  ['Lower leg','calfResponse','Muscle response',0,100],
  ['Lower leg','kneeResponse','Knee response',0,100],
  ['Lower leg','calfStiffness','Tissue stiffness',0,80,-50],
  [spring,'toeSpring','Spring response',0,100],
  [spring,'restCurl','Resting curvature',40,100],
  [spring,'springStiffness','Stiffness'],
  [spring,'springDamping','Damping'],
  ...['bigtoe','indextoe','middletoe','ringtoe','littletoe'].map((name,i)=>
    [individual,name+'RestCurl',['Big toe','Second toe','Third toe','Fourth toe','Little toe'][i]])
].map(([group,id,label,value=100,max=200,min=0])=>({
  area:'Feet',kind:'response',group,id,label,default:value,min,max,unit:'%',step:1
}))
export const responseDefaults=Object.fromEntries(responseControls.map(c=>[c.id,c.default]))
export const padControls=responseControls.filter(c=>c.group===pads)
const material=responseControls.find(c=>c.id==='calfStiffness')
export const lowerLegControls=responseControls.filter(c=>c.group==='Lower leg'&&c!==material)

// Studio and the mesh must agree about explicit zero overrides and
// the attenuation between the muscle envelope and the outer skin.
export function legValue(digits,side,id){
  const gain=digits?.[side]?.[id]??digits?.[id]
  return Number.isFinite(gain)?Math.max(0,Math.min(100,gain)):0
}
export function calfTransmission(rest,index){
  return 1-.66*(rest?.calfPadding?.[index]??0)
}

// A material multiplier, not an extra source of muscle activation.
export function calfStiffness(digits,side){
  const k=digits?.[side]?.calfStiffness??digits?.calfStiffness
  return Number.isFinite(k)?(100+Math.max(material.min,Math.min(material.max,k)))*.01:1
}

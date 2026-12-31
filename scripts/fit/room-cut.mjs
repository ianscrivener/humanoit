// Generate an editable private draft, then cut one ordinary project garment.
// Keep recipe, wearer and intermediate results out of the imported item.
import {normalizeWardrobe} from '../../src/clothing/wardrobe.js'
import {wearerSections} from './room-packet.mjs'
import {external,json,write} from './room-files.mjs'
import {fittedPanel} from './room-panels.mjs'

function requireSupport(sections,key){
  if(!['torso','arm_l','arm_r'].includes(key)||!sections[key])
    throw Error('No usable '+key+' section. Inspect the wearer packet and its labels.')
  return sections[key]
}

// A fitted, strapless body panel and two separate arm sleeves. Never
// invent a shoulder seam across the gap between an arm and the torso.
export function exampleCut(packet){
  const sections=wearerSections(packet)
  const torso=requireSupport(sections,'torso')
  const y=torso.waist,top=Math.min(y+210,Math.floor(torso.max)-5)
  if(y<torso.min||top-y<60)throw Error('Identify a usable span above the waist before cutting the top.')
  const panels=[{
    support:'torso',region:'bodice',bridge:true,count:64,
    rows:[[y,5],[Math.round((y+top)/2),9],[top,4]],
    bands:[{edge:'start',width:28,lift:2,region:'waistband'}]
  }]
  for(const key of ['arm_l','arm_r']){
    const arm=requireSupport(sections,key)
    const start=Math.max(Math.round(.45*arm.elbow),Math.ceil(arm.min)+5)
    const end=Math.floor(Math.min(arm.wrist-12,arm.max-5))
    if(start>=arm.elbow||end-arm.elbow<40)throw Error('Identify a usable span across the '+key+' elbow.')
    panels.push({
      support:key,region:'sleeves',count:32,rows:[[start,4],[arm.elbow,10],[end,4]],
      bands:[{edge:'end',width:25,lift:2,region:'cuffs'}]
    })
  }
  return {version:1,body:packet.id,id:'practice',name:'Bandeau and arm sleeves',panels}
}

export function cutGarment(packet,recipe){
  if(recipe?.version!==1||recipe.body!==packet.id)throw Error('Use a version 1 recipe for this wearer revision.')
  const {id,name,panels}=recipe
  if(typeof name!=='string'||!name.trim()||name.length>80)throw Error('Choose a garment name of 1–80 characters.')
  if(!Array.isArray(panels)||!panels.length||panels.length>24)
    throw Error('Choose 1–24 fitted panels.')
  const sections=wearerSections(packet),parts=[]
  let vertices=0
  for(const panel of panels){
    const section=requireSupport(sections,panel.support)
    for(const part of fittedPanel(section,panel)){
      vertices+=part.positions.length/3
      if(vertices>40000||parts.length>=24)throw Error('Reduce the number of parts or panel resolution.')
      parts.push(part)
    }
  }
  const file={version:1,items:[{id,name,type:'projectGarment',geometry:{version:1,parts}}]}
  normalizeWardrobe(file)
  return file
}

if(import.meta.main){
  const [input,recipe,out,...extra]=process.argv.slice(2)
  if(!out||extra.length)throw Error('Use room-cut.mjs BODY.json example|RECIPE.json NEW_OUTPUT.json')
  const target=external(out,true),packet=json(input)
  const result=recipe==='example'?exampleCut(packet):cutGarment(packet,json(recipe))
  write(target,JSON.stringify(result,null,recipe==='example'?2:0))
  console.log(packet.id,recipe==='example'?'Saved an editable example.':'Saved a validated project garment.')
}

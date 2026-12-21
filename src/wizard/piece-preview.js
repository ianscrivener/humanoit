import {silhouetteMarks} from './silhouette.js'
import {isPiece} from './apparel.js'
import {fitReferences} from './model.js'

// Vertical bounds and lateral offsets in fractions of standing height.
// These are navigation crops, never evidence or replacement review images.
const regions=[
  [/\b(backpacks?|rucksack|knapsack|back pack|wings?)\b/,.10,.53,'side',.09],
  [/\b(headphones?|head phones?|headsets?|earmuffs?|earrings?|earbuds?)\b/,-.035,.19,'side'],
  [/\b(stubble|beard|facial hair|goatee|mou?stache)\b/,.04,.21],
  [/\b(glasses|sunglasses|goggles|eyewear|mask|visor)\b/,.005,.15],
  [/\b(hats?|caps?|beanie|helmet|headwear|crown|hood|headband)\b/,-.045,.16],
  [/\b(scarf|necktie|necklace|choker|bow tie|collar|tie)\b/,.065,.31],
  [/\b(shoes?|soles?|trainers?|sneakers?|loafers?|heels?|sandals?|footwear|slippers?)\b/,.77,1.055,'side'],
  [/\b(boots?|socks?|gaiters?)\b/,.66,1.035,'side'],
  [/\b(gloves?|gauntlets?|watch|wristwatch|wristbands?|bracelets?)\b/,.085,.32,'front',.395],
  [/\b(belts?|buckle|waistband|waist pack)\b/,.315,.54],
  [/\b(skirts?|shorts?|kilt)\b/,.31,.72],
  [/\b(pants|trousers|jeans|leggings|tights|stockings|joggers|bottoms)\b/,.32,.99],
  [/\b(dress(?! shirts?\b)|gown|robe|overalls|jumpsuit|cloak|trench|long coat)\b/,.08,.91],
  [/\b(jackets?|coats?|outerwear|hoodie|blazer|parka|sweater|cardigan|vest|armor|armour)\b/,.08,.565],
  [/\b(shirts?|tees?|tshirts?|blouse|polo|top|tank|jersey|undershirt)\b/,.11,.39]
]

export function piecePreview(nodes,node){
  if(!isPiece(node.id)||node.status==='locked')return
  const {outputs,apparel}=node
  const match=text=>regions.find(([pattern])=>pattern.test(text.toLowerCase()))
  const [,top,bottom,angle='front',offset=0]=match(node.title||'')||
    match(apparel?.features?.join(' ')||'')||[null,.105,.64]
  const sheet=outputs['fit-preview']||outputs['review-sheet']
  const proofs=apparel?.proofs?.filter(p=>p.kind==='detail'&&!p.stale&&p.imageId&&outputs[p.slot]===p.imageId)
  const detail=proofs?.find(p=>p.feature===apparel.weakest)||proofs?.[0]
  if(detail)return {kind:'detail',id:detail.imageId,angle:detail.meta?.angle==='left'?'side':'front',feature:detail.feature}
  const id=sheet||fitReferences(nodes,node.id)?.[angle]
  if(id)return {kind:sheet?'crop':'reference',id,angle,top,bottom,offset}
}

function anchors(image,x,y,w,h){
  const sample=document.createElement('canvas')
  sample.height=320
  sample.width=Math.min(640,Math.max(1,Math.round(320*w/h)))
  const g=sample.getContext('2d',{willReadFrequently:true})
  g.drawImage(image,x,y,w,h,0,0,sample.width,sample.height)
  const pixels=g.getImageData(0,0,sample.width,sample.height)
  // The full-body panels have charcoal letterboxing. Remove it before
  // estimating the silhouette, otherwise the frame itself looks like a body.
  const {data,width,height}=pixels
  function padding(i){
    return Math.abs(data[i]-52)+Math.abs(data[i+1]-55)+Math.abs(data[i+2]-59)<13
  }
  let left=0,right=width,top=0,bottom=height
  const column=i=>[.2,.4,.6,.8].every(t=>padding(4*(Math.floor(height*t)*width+i)))
  const row=i=>[.2,.4,.6,.8].every(t=>padding(4*(i*width+Math.floor(width*t))))
  while(left<width/3&&column(left))left++
  while(right>width*2/3&&column(right-1))right--
  while(top<height/3&&row(top))top++
  while(bottom>height*2/3&&row(bottom-1))bottom--
  let marks
  try{
    marks=silhouetteMarks(g.getImageData(left,top,right-left,bottom-top),false)
  }catch{
    // Older drafts can be unaligned or lack clean margins.
    marks=[.5,.07,.93]
  }
  const [center,crown,feet]=marks
  return {cx:x+w*(left+center*(right-left))/width,
    y:y+h*(top+crown*(bottom-top))/height,span:h*(feet-crown)*(bottom-top)/height}
}

export function drawPiece(canvas,image,plan){
  const {kind,angle,offset,top,bottom}=plan
  const w=image.naturalWidth,h=image.naturalHeight
  const count=kind==='reference'?1:2
  const panels=[]
  // comparison.js places the two 760 × 1290 panels in each 1600 square.
  for(let i=0;i<count;i++){
    const panel=kind==='reference'?[0,0,w,h]:
      [((angle==='side'?1600:0)+32+776*i)*w/3200,.1*h,760*w/3200,1290*h/1600]
    panels.push({panel,...anchors(image,...panel)})
  }
  // Keep both crops at the same scale so fit differences stay visible.
  const size=Math.max(...panels.map(p=>p.span))*(bottom-top)
  const side=320
  canvas.width=side*count
  canvas.height=side
  const g=canvas.getContext('2d')
  g.imageSmoothingQuality='high'
  g.fillStyle='#34373b'
  g.fillRect(0,0,canvas.width,canvas.height)
  for(const [i,{panel:[x,y,width,height],cx,y:crown,span}] of panels.entries()){
    const left=cx+offset*span-size/2,start=crown+span*(top+bottom)/2-size/2
    const scale=side/size
    g.save()
    g.beginPath()
    g.rect(i*side,0,side,side)
    g.clip()
    g.drawImage(image,x,y,width,height,i*side+(x-left)*scale,(y-start)*scale,width*scale,height*scale)
    g.restore()
  }
}

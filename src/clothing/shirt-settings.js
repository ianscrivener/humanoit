// Millimetres as [min, max, default]. Ease is the room added around the whole
// body or limb, never per panel.
export const shirtFits={
  Slim:{chestEase:85,waistEase:80,sleeveEase:75},
  Regular:{chestEase:125,waistEase:145,sleeveEase:100},
  Relaxed:{chestEase:175,waistEase:215,sleeveEase:130}
}
export const shirtRanges={
  chestEase:[50,260,125],waistEase:[40,320,145],sleeveEase:[50,200,100],length:[-160,100,0],
  sleeveLength:[-60,50,0],collarEase:[4,45,18],collarPoint:[55,100,76],cuffEase:[30,110,58]
}
export function shirtSettings(input={}){
  return Object.fromEntries(Object.entries(shirtRanges).map(([k,[a,b,v]])=>
    [k,Number.isFinite(input[k])?Math.max(a,Math.min(b,input[k])):v]))
}

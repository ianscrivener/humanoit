// The editor preference limits new edits only. Rendering and reloading a
// character must use its saved scale even after the slider is limited again.
const standard={min:.8,max:1.3}
const extended={min:.5,max:2.5}
export const headScaleRange=(limited=true)=>limited?standard:extended
export function fittedHeadScale(value){
  const scale=Number(value??1)
  return Number.isFinite(scale)?Math.max(extended.min,Math.min(extended.max,scale)):1
}

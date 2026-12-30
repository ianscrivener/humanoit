import {footBindingTriangles,footTopology,matchesFootTopology} from './foot-residual.js'
import {triangulate} from '../character/surface.js'
import {chooseDiagonals} from '../../services/character-body/geometry.mjs'

// A compact attachment addresses the first corner of an oriented triangle.
// Decode to welded point offsets once. A pose never looks up a face number.
export function coverPoints(cover,tri,sign){
  if(!tri||tri.length%3||Math.abs(sign)!==1)throw Error('Footsie 2 requires the matching cover topology.')
  const result=new Map()
  for(const [id,list] of Object.entries(cover)){
    const samples=[]
    for(let i=0;i<list.length;i+=2){
      const k=list[i],a=list[i+1],start=a-a%3
      if(!Number.isSafeInteger(a)||a<0||a>=tri.length||!Number.isSafeInteger(k)||k<0||k%3)
        throw Error('Invalid foot cover sample.')
      const b=start+(a+3+sign)%3,c=start+(a+3-sign)%3
      samples.push({k,a:3*tri[a],b:3*tri[b],c:3*tri[c]})
    }
    result.set(id,samples)
  }
  return result
}

// The first published package predates the reordering of the subdivision.
// Only its importer needs the old material chart. The regular body fitter,
// residuals and current attachments never request it.
export function attachmentOrder(body,expected,{vertex,faces}){
  const anchor=body.anchor??body.base
  if(!body.base||!vertex||!faces||faces.length%4||faces.length*3!==body.triangles.length*2||
     vertex.some(i=>!Number.isInteger(i)||i<0||i>=anchor.length/3)||
     faces.some(i=>!Number.isInteger(i)||i<0||i>=vertex.length))
    throw Error('Invalid foot attachment chart.')
  const diagonal=chooseDiagonals(body.base,faces,vertex)
  const triangles=triangulate(faces,diagonal).map(i=>vertex[i])
  if(footTopology({anchor,triangles})!==expected)
    throw Error('Footsie 2 attachment chart has a different topology.')
  return triangles
}

// The private upgrade packs three welded point IDs per contact. Validate
// each against the corresponding foot cage before using it for skin depth.
export function fittedCover(fit,side,record){
  const {cover,map}=fit[side],allowed=new Set(map),parts=record[side]
  if(!parts||!fit.sha256||record.sha256!==fit.sha256||record.topology!==fit.topology||
     Object.keys(parts).length!==Object.keys(cover).length)throw Error('Mismatched foot attachment record.')
  const result=new Map()
  for(const [id,list] of Object.entries(cover)){
    const ids=parts[id],samples=[]
    if(!(ids instanceof Uint16Array)||list.length%2||ids.length!==list.length/2*3||
       ids.some(i=>!allowed.has(i)))throw Error('Invalid foot attachment points.')
    for(let i=0,j=0;i<list.length;i+=2,j+=3){
      const k=list[i],a=ids[j],b=ids[j+1],c=ids[j+2]
      if(!Number.isSafeInteger(k)||k<0||k%3||a===b||b===c||a===c)throw Error('Invalid foot cover sample.')
      samples.push({k,a:3*a,b:3*b,c:3*c})
    }
    result.set(id,samples)
  }
  return result
}

export async function importFootCover(body,fit,side){
  const cover=fit[side]?.cover
  if(!cover||footBindingTriangles(body,fit.topology))return
  if(!matchesFootTopology(body,fit.topology))throw Error('Incompatible foot cover topology.')
  const {converted,inventory}=await import('../character/compatibility.js')
  if(Object.hasOwn(await inventory(),'foot-cover-v1'))
    return fittedCover(fit,side,await converted('foot-cover-v1'))
  // Older previews or a binding first installed after the upgrade.
  const tri=attachmentOrder(body,fit.topology,await converted('layout-combined'))
  return coverPoints(cover,tri,side==='left'?1:-1)
}

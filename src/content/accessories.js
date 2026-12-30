// Packages describe geometry, never executable code, URLs or filesystem paths.
// Validate embedded project copies through the same boundary as new installs.
import {z} from 'zod'
import {fingers,toes} from '../extremities/controls.js'

export const accessoryFormat='humanoit-accessories-1'
export const maxAccessoryBytes=128*1024
export const bandHeightFloor=digit=>fingers.includes(digit)?-50:0
export const mandrelRadius=84
export const isBandStack=design=>design.bands.length>1&&!design.paths.length
export const back=Math.PI*mandrelRadius
// The blank template is also the initial state of the drawing editor.
export function blankAccessory(){
  return readAccessory({packageId:'blank',version:1,design:{
    id:'band',name:'New band',digit:'ring',side:'right',bands:[{y:0,width:24}],
    fit:{height:40,scale:100,clearance:.2,thickness:1.8,roundness:90},
    finish:{color:'#edece9',roughness:.2,metalness:.96}
  }})
}
const number=(min,max)=>z.number().min(min).max(max)
const label=z.string().trim().min(1).max(64).regex(/^[^\x00-\x1f\x7f]+$/)
const packageId=z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
const version=z.int().positive()
const width=number(1,80)
const height=number(-75,75)
const band=z.strictObject({y:height,width})
const path=z.strictObject({
  points:z.array(z.tuple([number(-back,back),height])).min(2).max(64),
  width,closed:z.boolean().optional(),lift:number(0,6).optional()
})
const design=z.strictObject({
  id:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/),name:label,
  side:z.enum(['left','right','both']),digit:z.enum([...fingers,...toes]).optional(),
  fit:z.strictObject({height:number(-50,100),scale:number(40,150),thickness:number(.5,4),
    clearance:number(0,5),roundness:number(0,100),turn:number(-180,180).default(0),
    inclination:number(-15,15).optional(),bandShadow:number(0,100).optional()}),
  finish:z.strictObject({color:z.string().regex(/^#[\da-f]{6}$/i),metalness:number(0,1),roughness:number(0,1)}),
  fitSpan:number(.1,1).optional(),gauge:number(1,80).default(6),bands:z.array(band).max(8).default([]),paths:z.array(path).max(48).default([])
}).superRefine(({bands,paths,fit,digit},ctx)=>{
  const fail=message=>ctx.addIssue({code:'custom',message})
  if(fit.height<bandHeightFloor(digit))return fail('Negative band height is available only for fingers.')
  if(!bands.length&&!paths.length)return fail('Add at least one band or path.')
  let rows=bands.length*128
  for(const {width,y} of bands)if(Math.abs(y)+width/2>76)return fail('Band extends beyond the pattern.')
  for(const {points,closed} of paths){
    if(closed&&points.length<3)return fail('A closed path needs three points.')
    if(!closed)rows++
    for(let i=closed?0:1;i<points.length;i++){
      const [x,y]=points[i],[u,v]=points.at(i-1)
      if(Math.hypot(x-u,y-v)<.01)return fail('Remove repeated points.')
      rows+=Math.max(2,Math.ceil(Math.abs(x-u)/6))
    }
  }
  if(rows>1024)fail('Simplify the pattern to fit the mesh budget.')
})
const snapshot=z.strictObject({packageId,version,design})
const collection=z.strictObject({format:z.literal(accessoryFormat),id:packageId,version,title:label,
  designs:z.array(design).min(1).max(32).refine(list=>new Set(list.map(d=>d.id)).size===list.length,'Duplicate design ID.')})

function validate(schema,input){
  const result=schema.safeParse(input)
  if(result.success)return result.data
  const issue=result.error.issues[0]
  throw Error('Invalid accessory '+(issue.path.join('.')||'package')+'. '+issue.message)
}
export const readAccessory=input=>validate(snapshot,input)
export function accessoryPackage(input){
  const pack=validate(collection,input)
  if(new TextEncoder().encode(JSON.stringify(pack)).length>maxAccessoryBytes)throw Error('Accessory package exceeds 128 KB.')
  return pack
}
export function parseAccessories(text){
  if(new TextEncoder().encode(text).length>maxAccessoryBytes)throw Error('Accessory package exceeds 128 KB.')
  let data
  try{data=JSON.parse(text)}catch{throw Error('Choose a valid JSON accessory package.')}
  return accessoryPackage(data)
}

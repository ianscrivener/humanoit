import {z} from 'zod'

import {commands as controls,variations} from './controls-protocol.js'
import {commands as design} from './design-protocol.js'
import {commands as files} from './files-protocol.js'
import {commands as wizard} from './wizard-protocol.js'
import {commands as outfit} from './outfit-protocol.js'
import {commands as faceGroom} from './face-groom-protocol.js'
import {commands as groom} from './groom-protocol.js'
import {commands as garmentMaps} from './garment-maps-protocol.js'
import {commands as garmentFit} from './garment-fit-protocol.js'
import {commands as garmentCapture} from './garment-capture-protocol.js'
import {commands as sewing} from './sewing-protocol.js'
import {commands as garmentImport} from './garment-import-protocol.js'
import {commands as garmentBake} from './garment-bake-protocol.js'
import {commands as headfit} from './headfit-protocol.js'
import {commands as fit} from './fit-protocol.js'
import {mcpPorts} from '../../companion/ports.mjs'
export const port=mcpPorts[0]
export const endpoint='/humanoit/v1'
export const editorSuspend=4001
export const pairInput=z.strictObject({code:z.uuidv4(),port:z.literal(mcpPorts).optional()})
const color=z.string().regex(/^#[0-9a-fA-F]{6}$/)
const garment=z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)

// Both endpoints check the exact command's schema. The browser owns the
// grants. An assistant cannot select its own access level or file root.
export const maxInput=64*1024
export const maxOutput=24*1024*1024
function group(handler,entries){
  return Object.fromEntries(Object.entries(entries).map(([name,tool])=>[name,{...tool,handler}]))
}
export const commands={
  ...group('variation',variations),
  ...group('controls',controls),...group('files',files),...group('fit',fit),...group('headfit',headfit),
  ...group('garmentMaps',garmentMaps),...group('garmentFit',garmentFit),
  ...group('garmentCapture',garmentCapture),...group('outfit',sewing),
  ...group('garmentImport',garmentImport),...group('garmentBake',garmentBake),
  ...group('wizard',wizard),...group('outfit',outfit),...group('groom',groom),
  ...group('design',design),...group('faceGroom',faceGroom),
  humanoit_inspect:{
    description:'Check access, busy state, active panel, hair and garment colors. With editor control, files and capture report separate permissions. Check projects.writable before saving. No filenames or images.',
    inputSchema:z.strictObject({}),readOnly:true
  },
  humanoit_open_panel:{
    description:'Bring one editor panel into view. Requires control.',
    inputSchema:z.strictObject({panel:z.enum(['Body','Hair','Clothing'])})
  },
  humanoit_set_hair_color:{
    description:'Tint the applied hairstyle with a #RRGGBB color. Undoable. Requires control.',
    inputSchema:z.strictObject({color})
  },
  humanoit_set_garment_color:{
    description:'Dye the whole garment, including all regions. Use the ID from inspect. Undoable. Requires control.',
    inputSchema:z.strictObject({garment,color})
  }
}

// These wizard jobs need file access until completion, even after the
// scheduling command has returned its receipt.
export function wizardNeedsFiles(name,args){
  const event=name==='humanoit_wizard_update'&&args?.event
  return event?.type==='scan'||event?.type==='fitPhotos'&&event.refitOnCopy===true
}

export function permission(name,args){
  if(Object.hasOwn(design,name))return 'files'
  if(name==='humanoit_set_pose'&&args?.source)return 'files'
  if(name==='humanoit_inspect')return 'inspect'
  if(Object.hasOwn(sewing,name))return 'files'
  if(Object.hasOwn(garmentCapture,name)||Object.hasOwn(garmentFit,name))return 'capture'
  if(Object.hasOwn(wizard,name))return 'capture'
  if((name==='humanoit_read_pattern'||name==='humanoit_set_pattern')&&args?.id)return 'files'
  if(Object.hasOwn(groom,name)||Object.hasOwn(headfit,name))return 'files'
  if(name==='humanoit_vary')return 'capture'
  if(name==='humanoit_paint_face_hair')return 'capture'
  if(name==='humanoit_check_garment_motion'||name==='humanoit_capture'||name==='humanoit_smooth_face'&&args?.point)return 'capture'
  if(Object.hasOwn(files,name)||Object.hasOwn(fit,name))return 'files'
  return 'control'
}

export const hello=z.strictObject({nonce:z.uuidv4()})
export const proof=z.strictObject({signature:z.string().regex(/^[0-9a-f]{64}$/)})
export const requestEnvelope=z.strictObject({id:z.uuidv4(),name:z.string().regex(/^humanoit_[a-z0-9_]{1,80}$/),args:z.unknown(),api:z.int().positive().optional()})
export const request=requestEnvelope.extend({name:z.enum(Object.keys(commands)),api:z.literal(2).optional()})
export const state=z.strictObject({
  access:z.enum(['inspect','control']),panel:z.string().max(40),engine:z.enum(['epic','momentum']),
  busy:z.boolean(),busyReason:z.string().max(180).optional(),
  projects:z.strictObject({source:z.enum(['browser','companion','local']).nullable(),writable:z.boolean()}).optional(),
  files:z.boolean().optional(),capture:z.boolean().optional(),hairColor:color.nullable(),garments:z.array(z.strictObject({id:garment,color})).max(32)
})
export const reply=z.union([
  z.strictObject({id:z.uuidv4(),result:z.unknown()}),
  z.strictObject({id:z.uuidv4(),progress:z.string().min(1).max(180)}),
  z.strictObject({id:z.uuidv4(),error:z.string().max(180)})
])

// Both sides prove possession of the one-time code. Neither sends it on
// the socket. Bind the two proofs to different roles and a fresh challenge.
export function signingKey(code){
  return crypto.subtle.importKey('raw',new TextEncoder().encode(code),{name:'HMAC',hash:'SHA-256'},false,['sign'])
}
export async function sign(code,nonce,role){
  const utf8=new TextEncoder()
  const key=typeof code==='string'?await signingKey(code):code
  const data=await crypto.subtle.sign('HMAC',key,utf8.encode(endpoint+'/'+role+'/'+nonce))
  return Array.from(new Uint8Array(data),n=>n.toString(16).padStart(2,'0')).join('')
}

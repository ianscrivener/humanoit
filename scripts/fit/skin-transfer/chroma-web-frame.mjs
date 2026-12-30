import {migrateTextureMaps} from '../../../src/character/migrate-paint.js'
import {reviewFrame} from '../../../src/automation/review-capture.js'
import {getAsset} from '../../../src/app/storage.js'
import {web} from '../../../src/platform/host.js'
import {groomTopology} from '../../../src/portrait/fiber-recipe.js'
import {packFaceChroma} from '../../../src/skin/face-chroma.js'
import {bitmap} from '../../../src/studio/overrides.js'
import {png} from '../../../src/hair-studio/locks/game-glb.js'
import {loadPacket,hashes} from '../render-lab/packet.mjs'
import {nativeScene} from '../render-lab/native.mjs'
import {normalStatus} from '../render-lab/normal-score.mjs'
import {parityStats} from '../render-lab/confidence.mjs'
import {logDelta} from './analysis.mjs'
import {open} from '../facial-hair/sampling/editor.mjs'
import {PCFSoftShadowMap,WebGLRenderer} from 'three'

// The Web editor intentionally exposes no window.humanoit. Use its
// ordinary document reader, fitted identity and native review renderer
// in an isolated QA page, just like the strand sampling tool.
export async function openWeb(file){
  const {ctx}=await open(file)
  if(!ctx.body.nativeOnly)throw Error('Use a Web profile for chart verification.')
  const renderer=new WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance',preserveDrawingBuffer:true})
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=PCFSoftShadowMap
  renderer.shadowMap.autoUpdate=false
  ctx.stage={renderer,model:ctx.model}
  return ctx
}

const keys=['front','left']
const accurate=p=>p.meanByte<=.35&&p.changedFraction<=.005
async function readPixels(file,size){
  const image=await bitmap(file)
  try{
    if(image.width!==size||image.height!==size)throw Error('Unexpected migrated chroma resolution.')
    const g=new OffscreenCanvas(size,size).getContext('2d')
    g.drawImage(image,0,0)
    return g.getImageData(0,0,size,size).data
  }finally{image.close()}
}
function encode(data){
  let value=''
  for(let i=0;i<data.length;i+=8192)value+=String.fromCharCode(...data.subarray(i,i+8192))
  return btoa(value)
}
async function digest(bytes){
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return [...new Uint8Array(hash)].map(p=>p.toString(16).padStart(2,'0')).join('')
}

function evaluate(view,before,after){
  let pixels=0,changed=0,mass=0,delta=0,a=0,b=0
  const {photo,confidence,exclude}=view
  for(let i=0;i<exclude.length;i++){
    if(exclude[i]||confidence[i]<128||photo[4*i+3]<250)continue
    const j=4*i,q=confidence[i]/255
    const old=logDelta(photo,before,j).slice(1)
    const next=logDelta(photo,after,j).slice(1)
    const d=Math.hypot(old[0]-next[0],old[1]-next[1])
    if(!Number.isFinite(d))throw Error('Non-finite web chroma measurement.')
    pixels++;mass+=q
    if(d>.006)changed++
    delta+=q*d;a+=q*(old[0]**2+old[1]**2);b+=q*(next[0]**2+next[1]**2)
  }
  return {pixels,changed,before:Math.sqrt(a/mass),after:Math.sqrt(b/mass),meanChange:delta/mass,
    pass:changed>=12&&b<a}
}

// Project only the verified correction to the Web chart. The Web project,
// its fitted geometry, its existing normal and its roots remain independent.
export async function convert(ctx,{project,atlas,packet},manifest){
  if(!import.meta.env?.DEV||!web||new URL(location.href).searchParams.get('qa')!=='1')throw Error('Use the Web QA editor.')
  if(!ctx.body?.nativeOnly)throw Error('Open the matching native Web project.')
  if(ctx.s.attachments.mapFaceChroma)throw Error('A Web chroma already exists.')
  const lab=await loadPacket(packet)
  const size=manifest.atlas.size
  if(!lab.report.ready||Object.entries(manifest.hashes).some(([k,v])=>lab.report.hashes[k]!==v))
    throw Error('Use the exact calibration packet associated with the verified original study.')
  const bytes=new Uint8Array(await atlas.arrayBuffer())
  if(await digest(bytes)!==manifest.files.png)throw Error('Source chroma changed.')
  const state={look:ctx.s.look,attachments:{mapFaceChroma:{id:manifest.files.png,width:size,height:size}}}
  let data
  await migrateTextureMaps(ctx.body,state,async()=>bytes,async(payload,name,meta)=>{
    data=payload
    return {...meta,id:await digest(data),name}
  })
  if(!data||state.attachments.mapFaceChroma.chart!=='petite-v1')throw Error('The Web editor did not migrate this chroma.')
  const rgba=await readPixels(data,size)
  let active=0
  for(let i=0;i<rgba.length;i+=4){
    if(rgba[i+3]!==255)throw Error('The migrated chroma is not opaque.')
    if(rgba[i+2]>0)active++
  }
  if(!active)throw Error('The Web chart lost all colour samples.')
  const asset=png(size,rgba)
  const topology=groomTopology(ctx.body)
  if(ctx.s.look.fiberRecipe?.topology&&ctx.s.look.fiberRecipe.topology!==topology)
    throw Error('The Web groom does not match this topology.')
  const frame=reviewFrame(ctx,'head')
  const previous=await hashes(ctx,frame,atlas,packet)
  const scene=await nativeScene(ctx,frame)
  const {settings,relights}=lab.report
  const cameras=keys.map(k=>lab[k].camera),view=lab.front
  let control,normal
  try{
    normal=normalStatus(scene.overrides,ctx.s,scene.scatterPass)
    control=scene.draw(settings,view,{cameras})
  }finally{scene.dispose()}
  const baseline=control.map((p,i)=>parityStats(p,lab[keys[i]].render))
  const report={baseline,normal,topology,chart:'petite-v1',size,active,
    note:'Native chart migration and paired Web replay on the original study cameras. This is a conversion test, not a fresh Web calibration.'}
  async function verify(current,id){
    const {s}=current
    const next=reviewFrame(current,'head')
    if(s.attachments.mapFaceChroma?.id!==id||s.attachments.mapFaceChroma?.chart!=='petite-v1'||
      groomTopology(current.body)!==topology)throw Error('Wrong reopened chart or groom binding.')
    const fresh=await hashes(current,next,atlas,packet)
    if(fresh.geometry!==previous.geometry)throw Error('Web geometry changed during chroma verification.')
    if(await digest(await getAsset(id))!==id)throw Error('The Web chroma bytes changed on readback.')
    const scene=await nativeScene(current,next)
    try{
      const active=normalStatus(scene.overrides,s,scene.scatterPass)
      if(JSON.stringify(active)!==JSON.stringify(normal))throw Error('Web normal or scatter changed.')
      const u=scene.overrides.uniforms,slot=u.customFaceChroma?.value
      const tex=u.customLayers?.value,image=tex?.image
      if(!slot||slot.x<0||slot.y!==1||!tex.isDataArrayTexture||image.width!==size||image.height!==size||
         image.depth<=slot.x||tex.flipY||tex.colorSpace!=='')throw Error('Web chroma did not load.')
      const packed=packFaceChroma(rgba.slice())
      if(!packed.every((v,j)=>image.data[slot.x*packed.length+j]===v))throw Error('Migrated chroma readback mismatch.')
      report.shaderBytes=packed.length
      const off=scene.draw(settings,view,{cameras,withoutChroma:true})
      const on=scene.draw(settings,view,{cameras})
      report.disabled=off.map((p,i)=>parityStats(p,control[i]))
      report.measurement=keys.map((k,i)=>evaluate(lab[k],control[i],on[i]))
      report.relights=relights.map(rig=>{
        const a=scene.draw(rig,view,{cameras,withoutChroma:true}),b=scene.draw(rig,view,{cameras})
        return keys.map((k,i)=>parityStats(a[i],b[i]))
      })
      report.pass=report.disabled.every(accurate)&&report.measurement.every(q=>q.pass)&&
        report.relights.every(data=>data.every(r=>r.maxByte>2&&r.changedFraction>0))
      return report
    }finally{scene.dispose()}
  }
  return {png:encode(asset),report,verify}
}

import {engineFor,bindRuntime} from '../../../src/app/runtime.js'
import {readProject,getAsset} from '../../../src/app/storage.js'
import {HEAD} from '../../../src/head/archive.js'
import {groomTopology} from '../../../src/portrait/fiber-recipe.js'
import {web} from '../../../src/platform/host.js'
import {converted,prepareLocalFiles} from '../../../src/character/compatibility.js'
import {paintChart} from '../../../src/character/paint-transfer.js'
import {transferPlan} from '../../../src/character/texture-transfer.js'
import {linearPng} from '../../../src/platform/linear-png.js'
import {createOverrides,bitmap} from '../../../src/studio/overrides.js'
import {faceTile} from './uv.mjs'
import {directionCheck} from './directions.mjs'

async function hash(bytes){
  const data=await crypto.subtle.digest('SHA-256',bytes)
  return [...new Uint8Array(data)].map(x=>x.toString(16).padStart(2,'0')).join('')
}
function base64(data){
  let s=''
  for(let i=0;i<data.length;i+=8192)s+=String.fromCharCode(...data.subarray(i,i+8192))
  return btoa(s)
}

// Use normal app entry points in a new session. No page globals, file
// handles, Companion requests, application patches, or live saves.
export async function inspect(bytes,{mode,projectHash,fitted=false}){
  if(await hash(bytes)!==projectHash)throw Error('Study changed during readback.')
  if(web!==(mode!=='original'))throw Error('Use the original and Web development builds in that order.')
  await prepareLocalFiles()
  const {root,library}=await engineFor('epic')
  if(!!root.nativeOnly!==web)throw Error('Unexpected character profile.')
  await root.enableReference()
  await root.enableHead()
  const s=await readProject(bytes,library),ctx={}
  const previous=s.attachments.mapFaceNormal.id
  bindRuntime(ctx)
  await ctx.openIdentity(s)
  const {body}=ctx,tile=faceTile(body),meta=s.attachments.mapFaceNormal
  if((meta.chart??'original')!==tile.chart||((mode==='convert')!==(previous!==meta.id)))
    throw Error('Unexpected normal texture migration.')
  const rest=ctx.fitIdentity().restPositions.slice(0,3*HEAD)
  const controls=structuredClone(s)
  delete controls.head.wrap
  const initial=ctx.fitIdentity(false,controls).restPositions.slice(0,3*HEAD)
  const wrapHash=await hash(new TextEncoder().encode(JSON.stringify(s.head.wrap)))
  const maps=createOverrides()
  try{
    await maps.restore(s.attachments,getAsset,8192)
    maps.update(s.look)
    const u=maps.uniforms,map=u.customRelief.value
    if(!maps.enabled||!map?.isDataArrayTexture||map.flipY||map.colorSpace!=='')
      throw Error('Expected active, linear, unflipped tangent map.')
    const {width,height:size,data}=map.image
    if(size!==meta.width||size!==meta.height||width!==2*size)throw Error('Unexpected map resampling.')
    const rgb=new Uint8Array(3*size*size)
    for(let y=0,j=0;y<size;y++)for(let x=0,k=y*width*4;x<size;x++,k+=4){
      rgb[j++]=data[k];rgb[j++]=data[k+1];rgb[j++]=data[k+2]
    }
    const sign=u.customGreen.value
    const info={wrapHash,meta,rgbSha256:await hash(rgb),green:sign,scatter:u.customFaceScatter?.value??0,
      strength:u.customFace.value.y,detail:u.customFaceDetail.value,chart:tile.chart,groomTopology:groomTopology(body),
      faceTriangles:tile.face.reduce((a,b)=>a+b,0),surfaceFlow:body.surfaceFlow??null}
    if(web)info.revision=(await (await fetch('/character/fitted/manifest.json')).json()).revision
    const out={rest:Array.from(rest),initial:Array.from(initial),info}
    if(mode==='convert'){
      const image=await bitmap(await getAsset(previous))
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=size
      const g=canvas.getContext('2d')
      try{g.drawImage(image,0,0)}finally{image.close()}
      const original=g.getImageData(0,0,size,size).data
      const {triangles,indices}=body.chartSource??body
      const source=paintChart(await converted('layout-combined'),triangles,0,body.headEnd,0)
      const target={indices:indices.subarray(0,body.headEnd),uv:tile.uv}
      const check=native=>directionCheck({positions:rest,triangles,source,target,original,
        native,size,directX:sign<0})
      out.directions=check(rgb)
      if(fitted){
        // The standard import uses the bind pose. Rotate a copy using the
        // matching fitted head to isolate the effect of that choice.
        const project=transferPlan(source,target,size,4,null,{positions:rest,triangles:triangles.subarray(0,body.headEnd)})
        const {data:converted}=project({data:original,size,channels:4,normal:true,directX:sign<0})
        for(let i=0,j=0;i<converted.length;i+=4){
          const x=converted[i]-127.5,y=converted[i+1]-127.5,z=converted[i+2]-127.5
          if(z<=0)throw Error('Normal conversion crossed the surface.')
          const k=127.5/Math.hypot(x,y,z)
          rgb[j++]=Math.round(x*k+127.5)
          rgb[j++]=Math.round(y*k+127.5)
          rgb[j++]=Math.round(z*k+127.5)
        }
        out.fittedDirections=check(rgb)
        out.fittedRgbHash=await hash(rgb)
        out.png=base64(linearPng(rgb,size,size,3))
      }else out.png=base64(new Uint8Array(await getAsset(meta.id)))
    }
    return out
  }finally{maps.dispose()}
}

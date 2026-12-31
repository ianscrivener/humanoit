import * as T from 'three'
import {zipSync,strToU8,unzipSync,strFromU8} from 'fflate'
import {stride,N,validateGroom,retiredCut,accentMask} from './curves.js'
import {pigmentSampler} from './root-pigment.js'
import {guideWidth} from './guide-width.js'
import {bakeMotion} from './dynamics.js'
import {download,slug} from '../app/ui.js'
import {hairstyleBytes,hairstylePreview,validHairstyle} from '../platform/hairstyles.js'
import {size,origin,cell} from './contact.js'
import {decodeAsset,encodeAsset,validateGroomAsset} from './import.js'
import {lockInput} from './locks/session.js'
import {confirmHairExport,includeHairNotice} from './export-terms.js'
import {hairThumbnail} from './mannequin.js'
import {attachEditorGroomIdentity} from './groom-export.js'

const recipeLimit=2e6,archiveLimit=130e6

function atlas(){
  const canvas=document.createElement('canvas')
  canvas.width=256;canvas.height=512
  const ctx=canvas.getContext('2d')
  for(let i=0;i<125;i++){
    const x=i*2,light=Math.round(124+110*(.5+.5*Math.sin(i*153.7)))
    ctx.strokeStyle='rgb('+[light,light,light]+')'
    ctx.lineWidth=i<6||i>118?1:3.5
    ctx.beginPath();ctx.moveTo(x,0)
    ctx.bezierCurveTo(x+17,185,x-18,327,126+(x-126)*.75,490+22*Math.sin(i*48.8))
    ctx.stroke()
  }
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace
  return map
}
function pigment(groom,tint,out){
  const mask=accentMask(groom),sample=pigmentSampler(groom,tint)
  const measure=groom.strandDetail===true&&(groom.rootLength||groom.rootOffsets?.some(Boolean))
  let arc=0
  return (guide,t,k)=>{
    if(!t)arc=0
    else if(measure)
      arc+=Math.hypot(out[k]-out[k-3],out[k+1]-out[k-2],out[k+2]-out[k-1])
    return sample(mask[guide],t,arc,guide)
  }
}
export function cards(studio,look){
  const {out}=studio.styled,n=out.length/stride,verts=[],uv=[],indices=[],color=[]
  const sample=pigment(look.groom,new T.Color(look.hairColor),out)
  const dir=new T.Vector3(),norm=new T.Vector3(),prev=new T.Vector3(),a=new T.Vector3(),b=new T.Vector3(),p=new T.Vector3()
  for(let i=0;i<n;i++){
    const start=i*stride
    norm.fromArray(out,start+12);norm.y-=1.61;norm.z-=.01;norm.normalize()
    for(let j=0;j<N;j++){
      const k=start+j*3,t=j/(N-1)
      p.fromArray(out,k)
      dir.subVectors(a.fromArray(out,Math.min(k+3,start+stride-3)),b.fromArray(out,Math.max(k-3,start))).normalize()
      const lateral=a.crossVectors(dir,norm).normalize()
      if(lateral.lengthSq()<.01)lateral.set(1,0,0)
      if(j&&prev.dot(lateral)<0)lateral.negate()
      prev.copy(lateral)
      const radius=(.006+.002*Math.sin(i*1.4))*(1-.92*t**4)
      const q=verts.length/3
      const c=sample(i,t,k)
      for(const side of [-1,1]){
        verts.push(...b.copy(p).addScaledVector(lateral,radius*side).toArray())
        uv.push((side+1)/2,1-t)
        const value=.92+.07*Math.sin(i*32)-look.groom.roots*.006*(1-t)**4
        color.push(c.r*value,c.g*value,c.b*value)
      }
      if(j)indices.push(q-2,q-1,q,q-1,q+1,q)
    }
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(verts,3))
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geo.setAttribute('color',new T.Float32BufferAttribute(color,3))
  geo.setIndex(indices);geo.computeVertexNormals()
  const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({side:T.DoubleSide,roughness:.54,vertexColors:true,map:atlas(),alphaTest:.36}))
  mesh.name='Baked hair cards'
  return mesh
}

function abcData(data,name,out,s,tint,ids,widths){
  const sample=pigment(s,tint,out)
  const n=out.length/stride,p=out.slice(),rgba=new Float32Array(n*N*4),radius=new Float32Array(n*N)
  const offsets=new Int32Array(n+1),uv=new Float32Array(n*2)
  for(let i=0;i<n;i++){
    offsets[i+1]=(i+1)*N
    const k=i*stride,guide=ids?.[i]??i,width=s.width*guideWidth(s,guide)
    uv[2*i]=.5+Math.atan2(p[k],p[k+2]-.01)/(2*Math.PI)
    uv[2*i+1]=.5+Math.atan2(p[k+1]-1.61,Math.hypot(p[k],p[k+2]-.01))/Math.PI
    for(let j=0;j<N;j++){
      const h=k+j*3,y=p[h+1],t=j/(N-1)
      p[h+1]=-p[h+2];p[h+2]=y
      const q=i*N+j
      radius[q]=width*.00000048*(1-.92*t**4)*(widths?widths[q]/255:1)
      sample(guide,t,h).toArray(rgba,4*q);rgba[4*q+3]=1
    }
  }
  for(const [key,v] of Object.entries({Positions:p,Offsets:offsets,Color:rgba,Radius:radius,RootUv:uv,LockId:new Int32Array(n),Count:n,PointCount:n*N}))data[name+key]=v
}
// Export the same fitted rest paths used by the editor. The intermediate
// buffers are deliberately testable before the actual Alembic writer runs.
export function editorGroomData(studio,groom,tint){
  const data={},styled=studio.styled,fibers=studio.view.fibers
  if(studio.base?.cut!==groom.cut||fibers.ids?.length!==groom.density)
    throw Error('Invalid groom export fitted cut or follower count.')
  abcData(data,'guide',styled.out,groom,tint)
  abcData(data,'render',fibers.out,groom,tint,fibers.ids,fibers.widths)
  return attachEditorGroomIdentity(data,studio.base,styled,fibers,studio.asset,groom.strandDetail===true)
}
export function readStyle(bytes){
  let total=0
  const files=unzipSync(new Uint8Array(bytes),{filter:f=>{
    if(!['style.json','wig.bin'].includes(f.name))return false
    total+=f.originalSize
    if(total>archiveLimit||f.name==='style.json'&&f.originalSize>recipeLimit)throw Error('Hair archive too large')
    return true
  }})
  if(!files['style.json']||files['style.json'].length>recipeLimit)throw Error('Missing hair recipe.')
  const data=JSON.parse(strFromU8(files['style.json']))
  if(data.version!==1||typeof data.color!=='string'||!/^#[0-9a-f]{6}$/i.test(data.color)||!data.groom||data.groom.pending)throw Error('Invalid hairstyle')
  validateGroom(data.groom,!!files['wig.bin'])
  if(data.groom.cut==='custom')validateGroomAsset(data.groom,decodeAsset(files['wig.bin']))
  return {...data,asset:data.groom.cut==='custom'?files['wig.bin']:undefined}
}

// Workspace cards take their label from the filename. Keep a usable title
// intact, including spaces and Unicode, without using the character name.
function workspaceName(groom){
  const title=typeof groom.title==='string'?groom.title.trim().replace(/\.hair$/i,'').trim():''
  return title&&validHairstyle(title+'.hair')?title:slug('Hairstyle '+(title||groom.cut))
}

// The old guide ribbons remain available through cards() for reference
// tools. All user exports consume the actual cut paths and coverage bake.
async function fittedCards(studio,look){
  const [bake,{staticMesh}]=await Promise.all([studio.ensureLocks(),import('./locks/game.js')])
  if(studio.locks!==bake)throw Error('The hairstyle changed. Export the new fit again.')
  return staticMesh(bake,studio.view.fibers,look)
}

export async function bake(ctx,type,{onProgress,signal,target='mobile',animation='auto'}={}){
  const studio=ctx.stage.figure.studio,look=ctx.s.look,s=look.groom
  if(retiredCut(s.cut))throw Error('Choose an available hairstyle before exporting.')
  const cut=s.cut,asset=studio.asset
  const current=()=>!signal?.aborted&&ctx.s.look.groom===s&&s.cut===cut&&studio.asset===asset
  if(signal?.aborted||!await confirmHairExport(s,asset,studio.assetId)||!current())return
  const name=type==='workspace'?workspaceName(s):slug(ctx.s.name)+'-'+cut
  // Every format below shares the same source check, including editable styles.
  const save=(bytes,suffix,mime)=>current()&&download(bytes,name+suffix,mime,{covered:false})
  if(type==='game'){
    const {packageHair}=await import('./locks/package.js')
    const result=await packageHair(ctx,name,onProgress,signal,{target,animation})
    if(!await save(result.bytes,(target==='mobile'?'-game':'-game-'+target)+'.zip','application/zip'))return
    ctx.notify('Game hair exported · '+target+' · '+result.clipName)
    return
  }
  if(type==='glb'){
    const {GLTFExporter}=await import('three/addons/exporters/GLTFExporter.js')
    const mesh=await fittedCards(studio,look)
    try{await save(await new GLTFExporter().parseAsync(mesh,{binary:true}),'.glb','model/gltf-binary')}
    finally{mesh.dispose()}
    return
  }
  if(type==='abc'){
    const {exportGroomAlembic}=await import('./alembicExport.ts')
    const data=editorGroomData(studio,s,new T.Color(look.hairColor))
    return save(exportGroomAlembic(data),'.abc')
  }
  const recipe={version:1,color:look.hairColor,groom:s,space:'Humanoit portrait-local meters, Y up',samples:N}
  const files={}
  includeHairNotice(files,s,asset,studio.assetId)
  if(cut==='custom')files['wig.bin']=new Uint8Array(encodeAsset(asset))
  if(type==='motion'){
    files['guides.f32']=new Uint8Array(bakeMotion(studio.styled,s,studio.colliders,90,studio.scalp,studio.contact).buffer)
    recipe.clip={frames:90,fps:30,layout:'frame, guide, point, xyz'}
  }
  if(type!=='style'&&type!=='workspace'){
    files['rest.f32']=new Uint8Array(studio.styled.out.buffer)
    files['fibers.f32']=new Uint8Array(studio.view.fibers.out.buffer)
    files['links.u16']=new Uint8Array(studio.view.fibers.ids.buffer)
    if(studio.view.fibers.times)files['guide-times.f32']=new Uint8Array(studio.view.fibers.times.buffer)
    files['hold.f32']=new Uint8Array(studio.styled.holds.buffer)
    recipe.colliders=studio.colliders
    if(studio.contact){
      files['contact.u8']=studio.contact.data
      recipe.contact={size,origin,cell,layout:'xyz, x fastest',zero:128,metersPerUnit:.0005}
    }
  }
  files['style.json']=strToU8(JSON.stringify(recipe))
  if(type==='live'){
    const view=studio.view
    const [locks,{runtimeZip}]=await Promise.all([studio.ensureLocks(),import('./locks/runtime.js')])
    if(locks!==studio.locks||studio.view!==view)throw Error('The hairstyle changed. Export the new fit again.')
    const src={...view.fibers,...lockInput(studio.base,studio.styled,view.fibers)}
    onProgress?.('Packing locks and textures')
    return save(await runtimeZip(files,locks,src,{signal,scalp:studio.scalp}),'-live.zip','application/zip')
  }
  const recipeSize=files['style.json'].length
  if(type==='workspace'&&(recipeSize>recipeLimit||recipeSize+(files['wig.bin']?.length??0)>archiveLimit))
    throw Error('Hair archive too large')
  const archive=zipSync(files,{level:1})
  if(type!=='workspace')return save(archive,type==='style'?'.hair':'-'+type+'.zip')

  // The ordinary editable archive retains its source notice. Both files
  // are compressed already, so the outer ZIP only pairs them for download.
  const file=name+'.hair'
  const url=hairThumbnail(ctx.stage.renderer,studio,look.hairColor),prefix='data:image/jpeg;base64,'
  if(!url.startsWith(prefix))throw Error('Could not create a JPEG hairstyle preview.')
  const jpg=Uint8Array.from(atob(url.slice(prefix.length)),c=>c.charCodeAt(0))
  const pair={[file]:hairstyleBytes(archive,false),[hairstylePreview(file)]:hairstyleBytes(jpg,true)}
  return save(zipSync(pair,{level:0}),'.zip','application/zip')
}
export async function withBakedHair(ctx,fn){
  const studio=ctx.stage.figure.studio
  if(!studio?.root.visible||ctx.s.look.groom.pending)return fn()
  const mesh=await fittedCards(studio,ctx.s.look)
  studio.root.parent.add(mesh)
  studio.root.visible=false
  try{return await fn()}finally{
    mesh.removeFromParent();mesh.dispose();studio.root.visible=true
    // A still viewport can retain the temporary cards after the export.
    ctx.stage.render()
  }
}

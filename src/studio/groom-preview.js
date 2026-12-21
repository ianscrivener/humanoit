import * as T from 'three'
import {fiberShadows} from '../portrait/fiber-shadow.js'
import {lightFibers,fiberState} from '../portrait/fiber-light.js'
import {validateFidelity} from '../portrait/fidelity-settings.js'
import {exportGeometry,bakeOutfit} from './bake.js'
import {hybridPreviewMesh} from './fiber-export.js'
import {projectFibers} from './fiber-projection.js'
import {paintRoot} from './fiber-roots.js'
import {makeLight} from './rig-light.js'

// The mask inspector retains just two linear channels, top row first as in
// the PNGs. For a multi-group selection show the strongest root at each pixel.
export function groomMasks({atlas,hairs,retained,contacts=[],descriptor}){
  const {rootSize,footprintPx}=descriptor,{size}=atlas
  const coverage=new Uint16Array(size**2),roots=new Uint8Array(rootSize**2)
  atlas.each((tile,j,x,y)=>{
    coverage[y*size+x]=Math.round(65535*Math.min(1,tile.coverage[j]))
  })
  function mark({uv}){
    if(uv)paintRoot(roots,rootSize,uv.u,uv.v,footprintPx)
  }
  contacts.forEach(mark)
  hairs.forEach(mark)
  retained.forEach(mark)
  return {coverage,roots}
}

// Isolate the first tile on the disposable UV-split mesh. Keep the current
// viewpoint, crop around the head at a distance and respect closer framing.
function frameFace(geometry,figure,camera){
  const {anchor,baseIndex}=figure.body
  const {uv,position}=geometry.attributes,indices=geometry.index.array
  const extent=new T.Box3(),p=new T.Vector3()
  const aspect=camera.projectionMatrix.elements[5]/camera.projectionMatrix.elements[0]
  const projection=new T.Matrix4().makeScale(aspect,1,1)
  const toScreen=projection.clone().multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse).multiply(figure.mesh.matrixWorld)
  let n=0
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2]
    if(uv.getX(a)+uv.getX(b)+uv.getX(c)>1.5)continue
    indices[n++]=a;indices[n++]=b;indices[n++]=c
    // Exclude the neckline and shoulders below the facial growth zone
    // in the neutral template. Measure the actual pose in camera space.
    if(anchor[3*baseIndex[a]+1]>1.45)extent.expandByPoint(p.fromBufferAttribute(position,a).applyMatrix4(toScreen))
  }
  if(!n||extent.isEmpty())throw Error('The fitted head has no face tile.')
  geometry.setDrawRange(0,n)
  for(let i=0;i<uv.count;i++)uv.setX(i,2*uv.getX(i))
  const {x,y}=extent.getSize(p),zoom=1.85/Math.max(x,y)
  if(zoom>1){
    const center=extent.getCenter(p)
    projection.premultiply(new T.Matrix4().makeTranslation(-center.x,-center.y,0))
    projection.premultiply(new T.Matrix4().makeScale(zoom,zoom,1))
  }
  camera.projectionMatrix.premultiply(projection)
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
}

function readFrame(renderer,target){
  const {width,height}=target
  const pixels=new Uint8Array(width*height*4)
  renderer.readRenderTargetPixels(target,0,0,width,height,pixels)
  if(!pixels[3])throw Error('The graphics device could not render the face. Try a smaller tile.')
  const image=new ImageData(width,height),row=width*4
  for(let y=0;y<height;y++)image.data.set(pixels.subarray(y*row,(y+1)*row),(height-1-y)*row)
  return image
}

// Draw the posed portrait twice in one private scene. Only the groom and
// its two material maps change. No camera, scene graph or project edits.
export function groomPortraits(stage,geometry,{maps,composite,w,h}){
  const {figure,renderer,look}=stage
  const scene=new T.Scene(),camera=stage.camera.clone()
  frameFace(geometry,figure,camera)
  const light=makeLight(scene),owned=[]
  const keep=object=>{owned.push(object);return object}
  const previous=renderer.getRenderTarget(),shadow=renderer.shadowMap.needsUpdate
  function texture(bytes,srgb=false){
    const t=keep(new T.DataTexture(bytes,w,h))
    if(srgb)t.colorSpace=T.SRGBColorSpace
    t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipMapLinearFilter
    t.generateMipmaps=true;t.needsUpdate=true
    return t
  }
  function place(mesh,source){
    mesh.matrixAutoUpdate=false
    mesh.matrix.copy(source.matrixWorld)
    mesh.renderOrder=source.renderOrder
    mesh.frustumCulled=false
    scene.add(mesh)
  }
  try{
    light.setMood(look.light,look)
    renderer.shadowMap.needsUpdate=true
    scene.background=new T.Color(0x303642)
    const target=keep(new T.WebGLRenderTarget(1536,1536,{colorSpace:renderer.outputColorSpace,internalFormat:'RGBA8',samples:look.fiberOutput==='hybrid'?4:0}))
    // Studio blends transparent strands in display space. Use the same
    // display target convention as the adaptive viewport.
    target.isXRRenderTarget=true
    const material=keep(new T.MeshStandardMaterial({roughness:1,normalMap:texture(maps[2])}))
    const head=new T.Mesh(geometry,material)
    head.castShadow=head.receiveShadow=true
    place(head,figure.mesh)
    const fibers=new T.Group(),inverse=figure.portrait.face.matrixWorld.clone().invert()
    place(fibers,figure.portrait.face)
    fiberShadows(head,{face:fibers,group:fibers})
    const retained=[]
    figure.portrait.face.traverseVisible(source=>{
      if(!source.isMesh)return
      const mesh=new T.Mesh(source.geometry,source.material)
      place(mesh,source)
      if(source.userData.faceFibers){
        const ribbon=hybridPreviewMesh(source,look)
        if(ribbon){
          keep(ribbon.material);keep(ribbon.geometry)
          place(ribbon,source)
          ribbon.visible=false
          retained.push(ribbon)
        }
        // Independent camera uniforms and fade state. Borrow only geometry.
        lightFibers(mesh,{...look,fiberQuality:'high'},source.userData.fiberLayer)
        keep(mesh.material)
        const {points,widths}=source.userData.faceFibers
        Object.assign(fiberState(mesh),{points,widths})
      }
      if(source.userData.faceFibers||source.userData.portraitPreview){
        mesh.matrix.premultiply(inverse)
        fibers.add(mesh)
      }
    })
    function draw([base,roughness]){
      renderer.setRenderTarget(target)
      material.map=texture(base,true)
      material.aoMap=material.roughnessMap=texture(roughness)
      renderer.render(scene,camera)
      return readFrame(renderer,target)
    }
    const live=draw(maps)
    fibers.visible=false
    for(const mesh of retained)mesh.visible=true
    const baked=draw(composite)
    if(renderer.getContext().isContextLost())throw Error('The graphics device was interrupted. Retry with a smaller tile.')
    return {live,baked}
  }finally{
    renderer.setRenderTarget(previous)
    renderer.shadowMap.needsUpdate=shadow
    light.dispose()
    for(const item of owned)item.dispose()
  }
}

export function previewTile(stage,size,backend='cpu'){
  if(![512,1024,2048,4096].includes(size))throw Error('Choose a valid texture size.')
  const {figure,look,renderer}=stage
  validateFidelity(look)
  if(!look.faceFidelity||look.fiberOutput==='none'||figure.body.engine!=='epic')
    throw Error('Enable facial hair output on a fitted face.')
  if(renderer.capabilities.maxTextureSize<2*size)throw Error('Choose a smaller tile for this graphics device.')
  const geometry=exportGeometry(figure)
  try{
    const tile=bakeOutfit(stage,geometry,size,{tile:0,preview:true,projection:{backend}})
    const {groom}=tile
    if(!groom?.hairs.length&&!groom?.retained.length&&!groom?.contacts?.length)throw Error('No hair or shaved roots in this group. Choose another group or raise its density.')
    return {geometry,tile}
  }catch(error){
    geometry.dispose()
    throw error
  }
}

// The portrait pass repacks its private UVs and indices. Freeze the receiver
// first, keeping only the posed surface and shafts (not the 4K color maps).
export function areaProjector(geometry,{hairs,descriptor}){
  const receiverMesh={
    attributes:{position:geometry.attributes.position,uv:geometry.attributes.uv.clone()},
    index:geometry.index.clone()
  }
  const {mode,reachMm:reach}=descriptor
  return (x,y,zoom)=>{
    if(!Number.isFinite(x+y)||![3,12].includes(zoom))throw Error('Zoom in to choose a receiver area.')
    const full=4096,size=Math.round(full/zoom)
    const origin=t=>Math.min(full-size,Math.max(0,Math.round(t*full-size/2)))
    const left=origin(x),top=origin(y)
    const receiver=[left/(2*full),1-(top+size)/full,(left+size)/(2*full),1-top/full]
    const run=backend=>projectFibers(receiverMesh,hairs,{size,mode,reach,receiver,backend})
    const cpu=run('cpu'),gpu=run('gpu')
    const coverage=new Uint16Array(size*size)
    let maxDepth=0,maxCoverage=0,different=0
    // Both paths sample the same exact footprint. Report full precision
    // errors before quantizing the displayed grayscale channel.
    gpu.each((tile,i,u,v)=>{
      const ref=cpu.get(u,v)
      maxDepth=Math.max(maxDepth,Math.abs(tile.depth[i]-ref.depth[i]))
      maxCoverage=Math.max(maxCoverage,Math.abs(tile.coverage[i]-ref.coverage[i]))
      if(tile.segment[i]!==ref.segment[i])different++
      coverage[v*size+u]=Math.round(tile.coverage[i]*65535)
    })
    return {coverage,left,top,size,maxDepth,maxCoverage,different,projection:gpu.projection}
  }
}

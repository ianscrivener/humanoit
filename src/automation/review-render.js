import {Box3,Color,OrthographicCamera,SRGBColorSpace,Vector3,WebGLRenderTarget} from 'three'
import {previewMaterials} from '../studio/preview-materials.js'
import {CommandError} from './errors.js'

const width=1024,height=1152,aspect=width/height

// Procedural strand meshes can contain only an instanced template. The
// actual fitted points are in the portrait follower's local coordinates.
export function reviewBounds(figure,nodeId){
  const bounds=new Box3(),point=new Vector3()
  const {studio,portrait,group,mesh}=figure
  function include(root){
    root?.traverseVisible(object=>{
      const points=object.geometry?.attributes.position
      if(!object.isMesh||!points||points.itemSize!==3)return
      for(let i=0;i<points.count;i++)
        bounds.expandByPoint(point.fromBufferAttribute(points,i).applyMatrix4(object.matrixWorld))
    })
  }
  if(nodeId!=='hair'&&nodeId!=='head'){
    for(const child of group?.children??[mesh]){
      if(child===portrait?.group)continue
      include(child)
    }
  }
  if(nodeId==='hair'||nodeId==='clothing'){
    include(portrait?.hair)
    if(studio?.root.visible&&studio.view?.fibers.out)
      bounds.union(new Box3().setFromArray(studio.view.fibers.out).applyMatrix4(studio.view.mesh.matrixWorld))
  }
  return bounds
}

// Both cameras share one scale and baseline. Fit the wider of the two
// projections so real differences in reach and depth survive the capture.
export function reviewCameras(bounds,portrait){
  const center=bounds.getCenter(new Vector3()),size=bounds.getSize(new Vector3())
  let span=Math.max(size.y,size.x/aspect,size.z/aspect)*1.08
  if(portrait){
    center.copy(portrait.center)
    span=portrait.span
    if(!bounds.isEmpty()){
      const h=span/2
      const lower=Math.min(center.y-h,bounds.min.y-.025)
      const upper=Math.max(center.y+h,bounds.max.y+.025)
      center.y=(lower+upper)/2
      const radius=Math.max(...['x','z'].flatMap(axis=>[center[axis]-bounds.min[axis],bounds.max[axis]-center[axis]]))
      span=Math.max(upper-lower,2*(radius+.025)/aspect)
    }
  }
  if(!(span>0&&Number.isFinite(span)&&center.toArray().every(Number.isFinite)))
    throw new CommandError('Check the fitted geometry before capturing the comparison.')
  const h=span/2,w=h*aspect
  return [[0,0,4],[4,0,0]].map(offset=>{
    const camera=new OrthographicCamera(-w,w,h,-h,.01,10)
    camera.position.fromArray(offset).add(center)
    camera.lookAt(center)
    camera.updateMatrixWorld()
    return camera
  })
}

function canvasFor(frames){
  const canvas=document.createElement('canvas')
  canvas.width=width*frames.length
  canvas.height=height
  const ctx=canvas.getContext('2d'),image=ctx.createImageData(width,height)
  const stride=width*4
  for(const [tile,bytes] of frames.entries()){
    for(let i=0,j=bytes.length-stride;i<bytes.length;i+=stride,j-=stride)
      image.data.set(bytes.subarray(j,j+stride),i)
    ctx.putImageData(image,width*tile,0)
  }
  return canvas
}

function png(bytes,name){
  const canvas=canvasFor([bytes])
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
    if(blob)resolve(new File([blob],name+'.png',{type:'image/png'}))
    else reject(new CommandError('Could not encode the review capture.'))
  },'image/png'))
}

// The scene, shadow casters, cameras and framebuffer are private. Borrow
// the editor's GPU context only for two synchronous draws and readbacks.
export async function reviewFrames(renderer,scene,figure,nodeId,portrait,pipeline,inspect){
  const materials=previewMaterials()
  scene.background=new Color(0xeeeeee)
  scene.updateMatrixWorld()
  const cameras=reviewCameras(reviewBounds(figure,nodeId),nodeId==='variation'?null:portrait)
  // A crowd proposal pairs a full figure with the same face at portrait scale.
  if(nodeId==='variation')cameras[1]=reviewCameras(new Box3(),portrait)[0]
  const prev=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
  const {needsUpdate,enabled}=renderer.shadowMap
  const target=new WebGLRenderTarget(width,height,{colorSpace:SRGBColorSpace,samples:4})
  let frames
  try{
    renderer.setRenderTarget(target)
    renderer.shadowMap.enabled=true
    frames=cameras.map(camera=>{
      renderer.shadowMap.needsUpdate=true
      renderer.clear()
      scene.updateMatrixWorld()
      materials.prepare({figure,pipeline,renderer,camera})
      try{renderer.render(scene,camera)}
      finally{materials.restore()}
      const bytes=new Uint8Array(4*width*height)
      renderer.readRenderTargetPixels(target,0,0,width,height,bytes)
      if(!bytes.some((v,i)=>v!==bytes[i%4]))throw new CommandError('Review render was blank. Check the viewport.')
      return bytes
    })
    // Sample the private figure synchronously, before encoding or disposal.
    // Optional depth reads share the same cameras and renderer cleanup.
    inspect?.({renderer,scene,cameras,width,height})
  }finally{
    Object.assign(renderer.shadowMap,{needsUpdate,enabled})
    renderer.setRenderTarget(prev,face,level)
    target.dispose()
    materials.dispose()
  }
  if(nodeId==='variation'){
    const data=canvasFor(frames).toDataURL('image/png').split(',')[1]
    if(!data)throw new CommandError('Could not encode the variation preview.')
    return {mimeType:'image/png',data}
  }
  const [front,side]=await Promise.all([png(frames[0],nodeId+'-front'),png(frames[1],nodeId+'-side')])
  return {front,side}
}

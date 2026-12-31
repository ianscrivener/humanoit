import {screenDiffusion} from './screen-diffusion.js'
import {glassesPass} from '../clothing/night/glasses-pass.js'
import {frameBudget} from './frame-budget.js'
import * as T from 'three'
import {vertexShader,glareShader,compositeShader,resolveShader} from './quality-glsl.js'
import {currentQuality,renderDimensions} from './quality.js'

const sceneSamples=[[0,0],[.375,.125],[-.125,.375],[-.375,-.125],[.125,-.375]]
const shader=(fragmentShader,bindings)=>{
  const uniforms=Object.fromEntries(Object.entries(bindings).map(([k,value])=>[k,{value}]))
  return new T.ShaderMaterial({uniforms,vertexShader,fragmentShader,depthTest:false,depthWrite:false,
    blending:T.NoBlending,transparent:false,toneMapped:false})
}
export function qualityPipeline(renderer,restoreMaterials,onPreviewRefresh){
  const glasses=glassesPass(renderer)
  const float=renderer.extensions.has('EXT_color_buffer_float')
  const type=float?T.HalfFloatType:T.UnsignedByteType
  function target(depth=false,count=1){
    const depthTexture=depth?new T.DepthTexture(1,1,T.UnsignedIntType):null
    return new T.WebGLRenderTarget(1,1,{type,depthBuffer:depth,depthTexture,count})
  }
  const full=[target(true),target(),target()],fast=[target(true),target(),target()]
  // Unprocessed Studio blends transparent fibers and fabric in display
  // space. Three uses the XR target flag for display-referred output,
  // including shader conversion and an unencoded RGBA8 attachment.
  // A linear HDR intermediate here changes lace, hair and floor brightness.
  const display=new T.WebGLRenderTarget(1,1,{colorSpace:renderer.outputColorSpace})
  display.isXRRenderTarget=true
  const buffer=[target(),target()]
  const present=shader(`
    varying vec2 st;
    uniform sampler2D image;
    void main(){
      gl_FragColor=texture2D(image,st);
    }`,{image:null})
  const view=new T.Camera(),geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
  const filter=shader(glareShader,{source:null,stepUV:new T.Vector2(),exposure:1,isolate:true})
  const resolve=shader(resolveShader,{incoming:null,history:null,weight:1})
  const composite=shader(compositeShader,{
    image:null,viewDepth:null,glare:null,texel:new T.Vector2(),
    lens:new T.Vector4(),grade:new T.Vector4(),fx:new T.Vector4(),projection:new T.Vector4(),gate:new T.Vector4(),
    perspective:true,indirectLight:true,smoothEdges:true,blur:0,blurLimit:0,blueFix:0,motion:new T.Matrix4()
  })
  const quad=new T.Mesh(geometry,present)
  quad.frustumCulled=false
  // Resolve the display blit's uniforms before any expensive scene draws
  // are queued. Otherwise the first adaptive frame synchronously waits for
  // all of them when Three queries the new program's link status.
  if(renderer.getPixelRatio()>1.25){
    renderer.compile(quad,view)
    renderer.properties.get(present).currentProgram.getUniforms()
  }
  const previous=new T.Matrix4(),now=new T.Matrix4(),inverse=new T.Matrix4(),original=new T.Matrix4()
  const u=composite.uniforms
  let delayed=0,request=0,valid=false,refinements=0,live=false,active=false
  const stats={width:0,height:0,samples:0,hdr:float,processing:false}
  const budget=frameBudget(renderer,stats)
  let evict,diffusion
  function trim(){
    clearTimeout(evict)
    evict=0
    display.setSize(1,1)
    for(const t of fast)t.setSize(1,1)
  }
  function pass(material,to){
    quad.material=material
    renderer.setRenderTarget(to)
    renderer.render(quad,view)
  }
  function cancel(){
    clearTimeout(delayed);cancelAnimationFrame(request);delayed=request=0
  }
  function clear(){
    cancel()
    if(active)for(const rt of [...full,...fast,...buffer])rt.setSize(1,1)
    active=false;valid=false
  }
  function apply(appearance){
    const profile=currentQuality(appearance?.quality)
    const shadows=profile?.flags.bDynamicShadows!==false
    if(renderer.shadowMap.enabled!==shadows){
      renderer.shadowMap.enabled=shadows
      renderer.shadowMap.needsUpdate=true
    }
    if(live!==!!profile){valid=false;live=!!profile;trim()}
    if(!profile&&active)clear()
  }
  function draw(scene,camera,orbit,look,still=false){
    cancel()
    const output=renderer.getRenderTarget()
    const adaptive=!still&&!output
    const start=performance.now()
    const dragging=adaptive&&orbit.state>=0
    const pressure=adaptive?budget.begin(dragging):0
    function paint(level){
      const transmission=renderer.transmissionResolutionScale
      renderer.transmissionResolutionScale=level?Math.min(transmission,.5):transmission
      camera.userData.dragging=dragging
      camera.userData.previewError=1+.18*level
      stats.pressure=level
      try{renderScene(scene,camera,orbit,look,still,level,output)}
      finally{
        // WebGLRenderer skips scene.onAfterRender when a draw throws.
        restoreMaterials?.()
        renderer.transmissionResolutionScale=transmission
        camera.userData.dragging=false
        camera.userData.previewError=1
        camera.userData.previewScale=1
      }
    }
    try{paint(pressure)}finally{if(adaptive)budget.end(start)}
    if(pressure&&!dragging)delayed=setTimeout(()=>{request=requestAnimationFrame(()=>{
      paint(0);if(adaptive)onPreviewRefresh?.()
    })},145)
  }
  function renderScene(scene,camera,orbit,look,still,pressure,output){
    const profile=currentQuality(look?.quality)
    const canvas=renderer.domElement
    const desired=pressure===4?.625:pressure===3?.72:pressure===2?.86:1
    const scale=stats.scale=Math.max(desired,Math.min(1,1.25/renderer.getPixelRatio()))
    camera.userData.previewScale=scale
    if(scale<1&&evict){clearTimeout(evict);evict=0}
    if(scale===1&&!evict&&(fast[0].width>1||display.width>1))evict=setTimeout(trim,12000)
    const [frame,temp,light]=scale<1?fast:full
    const settings=look?.realisticShading
    const scatter=settings?.diffusion>0&&profile?.flags.bSubsurfaceScattering!==false
    if(diffusion&&!scatter){diffusion.dispose();diffusion=null}
    if(output||!profile&&scale===1&&!scatter){
      stats.width=canvas.width;stats.height=canvas.height;stats.samples=1;stats.processing=false
      glasses.render(scene,camera,!output&&!still);return
    }
    if(scatter)diffusion??=screenDiffusion(renderer,target,shader,pass)
    if(!profile){
      const w=Math.max(1,Math.round(canvas.width*scale)),h=Math.max(1,Math.round(canvas.height*scale))
      stats.width=w;stats.height=h;stats.samples=1;stats.processing=!!diffusion
      const surface=diffusion?.display??display
      surface.setSize(w,h)
      try{
        renderer.setRenderTarget(surface)
        glasses.render(scene,camera,!output&&!still)
        if(diffusion)diffusion.draw(scene,camera,surface,settings)
        else{
          present.uniforms.image.value=surface.texture
          pass(present,output)
        }
      }finally{renderer.setRenderTarget(output)}
      return
    }
    active=true
    const {flags:f,post:p,optics:o}=profile
    const [w,h]=renderDimensions(canvas.width*scale,canvas.height*scale,profile,renderer.capabilities.maxTextureSize,still)
    const canAccumulate=f.bTemporalAA&&!camera.userData.dragging&&!pressure&&!still&&w*h<=6000000
    if(frame.width!==w||frame.height!==h)valid=false
    frame.setSize(w,h)
    // Three replaces an attached DepthTexture on a render target resize.
    // Always take the texture from the current target, never a cached copy.
    u.viewDepth.value=frame.depthTexture
    u.texel.value.set(1/w,1/h)
    now.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    inverse.copy(now).invert()
    if(valid)u.motion.value.multiplyMatrices(previous,inverse)
    else u.motion.value.identity()
    previous.copy(now)
    const proj=camera.projectionMatrix.elements
    const perspective=!!camera.isPerspectiveCamera
    const crop=camera.view?.enabled?camera.view:null
    if(crop)u.gate.value.set(crop.width/crop.fullWidth,crop.height/crop.fullHeight,
      crop.offsetX/crop.fullWidth,1-(crop.offsetY+crop.height)/crop.fullHeight)
    else u.gate.value.set(1,1,0,0)
    u.projection.value.set(proj[0],proj[5],proj[10],proj[14])
    u.perspective.value=perspective
    u.indirectLight.value=f.bGlobalIllumination&&pressure<3
    const focus=o.focus>0?o.focus*.01:orbit.getDistance()
    // A tiled still keeps the full lens and increases the sampling density.
    const fraction=u.gate.value.x
    const focal=.5*proj[0]*fraction*.02489
    const circle=f.bDepthOfField&&perspective&&o.fstop>0?focal*focal*w/(.04978*fraction*o.fstop*Math.max(.001,focus-focal)):0
    u.lens.value.set(focus,circle,0,0)
    const tone=f.bTonemapper
    // Manual exposure uses a 1/60 s, ISO 100 camera when the physical lens
    // option is on. A zero f-stop means a pinhole (no optical blur).
    const exposureScale=p.AutoExposureApplyPhysicalCameraExposure?1/(60*(o.fstop||2.8)**2):1
    const exposure=2**p.AutoExposureBias*exposureScale
    u.grade.value.set(exposure,p.VignetteIntensity,tone?p.ExpandGamut:0,tone?p.ToneCurveAmount:0)
    u.blueFix.value=tone?p.BlueCorrection:0
    u.fx.value.set(p.BloomIntensity,p.LensFlareIntensity,0,0)
    u.blur.value=valid&&!still?p.MotionBlurAmount:0
    u.blurLimit.value=p.MotionBlurMax*.01
    valid=!still
    const glare=p.BloomIntensity+p.LensFlareIntensity>0
    if(glare){
      const tw=Math.max(1,w>>2),th=Math.max(1,h>>2)
      light.setSize(tw,th);temp.setSize(tw,th)
    }else{light.setSize(1,1);temp.setSize(1,1)}
    if(!f.bTemporalAA||!pressure&&w*h>6000000)for(const target of buffer)target.setSize(1,1)
    stats.width=w;stats.height=h;stats.processing=true
    refinements=0
    function sample(){
      const j=refinements
      const [x,y]=sceneSamples[j]
      const previousTarget=renderer.getRenderTarget()
      original.copy(camera.projectionMatrix)
      try{
        if(j){
          const values=camera.projectionMatrix.elements
          values[perspective?8:12]+=x*2/w
          values[perspective?9:13]+=y*2/h
          camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
        }
        renderer.setRenderTarget(frame)
        glasses.render(scene,camera,!output&&!still)
        let src=diffusion?diffusion.draw(scene,camera,frame,settings):frame.texture
        resolve.uniforms.incoming.value=src
        if(j){
          resolve.uniforms.history.value=buffer[1-(j&1)].texture
          resolve.uniforms.weight.value=1/(j+1)
          pass(resolve,buffer[j&1])
          src=buffer[j&1].texture
        }
        u.image.value=src
        if(glare){
          const g=filter.uniforms
          g.exposure.value=exposure;g.source.value=src;g.isolate.value=true
          g.stepUV.value.set(1/temp.width,0)
          pass(filter,temp)
          g.source.value=temp.texture;g.isolate.value=false
          g.stepUV.value.set(0,1/light.height)
          pass(filter,light)
          u.glare.value=light.texture
        }else u.glare.value=null
        if(j)u.blur.value=0
        u.smoothEdges.value=f.bTemporalAA&&j===0
        pass(composite,previousTarget)
        stats.samples=++refinements
      }finally{
        if(j){
          camera.projectionMatrix.copy(original)
          camera.projectionMatrixInverse.copy(original).invert()
        }
        renderer.setRenderTarget(previousTarget)
      }
    }
    function step(){
      // Seed history only once the camera actually settles. An interactive
      // frame never writes or samples either full-size history buffer.
      if(refinements===1){
        for(const target of buffer)target.setSize(w,h)
        resolve.uniforms.history.value=null
        resolve.uniforms.weight.value=1
        try{pass(resolve,buffer[0])}finally{renderer.setRenderTarget(output)}
      }
      sample()
      if(!still&&!output)onPreviewRefresh?.()
      if(refinements<sceneSamples.length)request=requestAnimationFrame(step)
    }
    sample()
    // Restart on motion. Never accumulate a stale silhouette across a rig
    // edit or camera cut. The first frame is always referenceable on its own.
    if(canAccumulate)delayed=setTimeout(()=>{request=requestAnimationFrame(step)},155)
  }
  function dispose(){
    cancel()
    clearTimeout(evict)
    diffusion?.dispose()
    budget.dispose()
    for(const t of [...full,...fast,display,...buffer,geometry,filter,resolve,composite,present])t.dispose()
  }
  return {draw,apply,stats,dispose,cancel,get capture(){return diffusion?.capture}}
}

import * as T from 'three'

// One full-size attachment per renderer, reused immediately by the next
// groom. Reading the nearest station ID instead of reconstructing depth
// avoids a view-dependent epsilon at skin scale. Zero means no blocker.
export const depthVS=`
flat out int vFiberID;
`
export const depthFS=`
flat in int vFiberID;
`
export const splitGLSL=`
  uniform highp sampler2D fiberFront;
  uniform int fiberPass;
  uniform sampler2D fiberThrough;
  uniform vec2 fiberOrigin;
  uniform float fiberResolve;
  uniform vec4 fiberViewport;
  // A separable tent on the three-times finer grid. Two neighboring
  // samples (2/9,1/9) collapse to one bilinear fetch. Accumulate
  // transmittance before reduction so two parallel fibers covering the
  // same half pixel do not cover the other half as well.
  float fiberResolvedOpacity(float alpha){
    vec2 pixel=floor(gl_FragCoord.xy-fiberViewport.xy)+.5;
    vec2 dx=3./vec2(textureSize(fiberThrough,0));
    vec2 p=(pixel-fiberOrigin)*dx;
    vec2 central=textureLod(fiberThrough,p,0.).rg;
    float fine=central.r;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
      if(x!=0||y!=0)fine+=textureLod(fiberThrough,p+vec2(x,y)*dx*(4./9.),0.).r;
    }
    float target=max(.001,fine/9.);
    if(central.g>.998)return alpha;
    // Scale every contributor's optical depth by the same factor.
    // Their product then matches the filtered transmittance, retaining
    // each visible contributor's original hue, order and illumination.
    float exponent=log(target)/log(max(.001,central.g));
    float resolved=1.-pow(max(.001,1.-alpha),exponent);
    return mix(alpha,resolved,fiberResolve);
  }
  bool fiberIsFront(){
    vec3 rgb=texelFetch(fiberFront,ivec2(gl_FragCoord.xy-fiberViewport.xy),0).rgb;
    ivec3 id=ivec3(rgb*255.+.5);
    return (id.x+256*id.y+65536*id.z)==vFiberID;
  }
`
const targets=new WeakMap()
const center=new T.Vector3(),matrix=new T.Matrix4()
const box=new T.Box3(),crop=new T.Vector4()
// Snap allocation sizes to tiles so tiny pose changes can move the
// rendered window without causing a texture reallocation each frame.
function browWindow(mesh,camera,bounds,w,h){
  if(!bounds||bounds.isEmpty())return crop.set(0,0,w,h)
  matrix.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld)
  box.copy(bounds).applyMatrix4(matrix)
  if(box.max.z>=-camera.near)return crop.set(0,0,w,h)
  box.applyMatrix4(camera.projectionMatrix)
  const left=Math.max(0,Math.floor(.5*(1+box.min.x)*w)-4)
  const bottom=Math.max(0,Math.floor(.5*(1+box.min.y)*h)-4)
  const right=Math.min(w,Math.ceil(.5*(1+box.max.x)*w)+4)
  const top=Math.min(h,Math.ceil(.5*(1+box.max.y)*h)+4)
  return crop.set(left,bottom,Math.min(w,128*Math.ceil((right-left)/128)),Math.min(h,128*Math.ceil((top-bottom)/128)))
}
function projectedScale(mesh,camera,h){
  const bounds=mesh.geometry.boundingSphere
  if(bounds)center.copy(bounds.center)
  else center.set(0,1.57,.09)
  center.applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
  const distance=camera.isOrthographicCamera?1:Math.max(.0001,-center.z)
  return .0005*h*Math.abs(camera.projectionMatrix.elements[5])*mesh.matrixWorld.getMaxScaleOnAxis()/distance
}

function acquire(renderer){
  let entry=targets.get(renderer)
  if(!entry){
    const target=new T.WebGLRenderTarget(1,1,{minFilter:T.NearestFilter,magFilter:T.NearestFilter})
    target.texture.name='Nearest facial fiber'
    targets.set(renderer,entry={target,users:0})
  }
  entry.users++
  return entry.target
}
function release(renderer){
  const entry=targets.get(renderer)
  if(entry&&!--entry.users){
    entry.target.dispose()
    targets.delete(renderer)
  }
}

const white=new Float32Array([1,1,1,1]),clear=new Float32Array(4),near=new Float32Array([1])

// Hair coverage is fractional even for a solid shaft. A binary depth
// write on the final buffer would punch holes in the layers behind it.
// Select a foreground sample in a private target, draw the remaining
// fragments, then composite that sample with the original camera shader.
export function fiberDepth(mesh,u,compileVertex,coverage,common){
  let owner,target,mask,rear,pose,through,filter,version=-1
  function dispose(){
    filter?.dispose()
    mask?.dispose()
    rear?.dispose()
    through?.dispose()
    through=filter=null
    u.fiberThrough.value=null
    if(owner)release(owner)
    owner=target=mask=rear=null
    u.fiberFront.value=null
  }
  mesh.material.addEventListener('dispose',dispose)
  function setup(renderer,material){
    if(owner!==renderer){
      dispose()
      owner=renderer
      target=acquire(renderer)
    }
    if(mask&&pose===u.pose&&rear.original===material&&version===material.version)return
    filter?.dispose()
    mask?.dispose()
    rear?.dispose()
    pose=u.pose
    version=material.version
    mask=new T.ShaderMaterial({
      name:'Facial fiber depth',vertexColors:true,side:T.DoubleSide,blending:T.NoBlending,
      toneMapped:false,defines:{...material.defines,FIBER_DEPTH:1},
      vertexShader:T.ShaderLib.standard.vertexShader,
      fragmentShader:`
        #include <common>
        #include <color_pars_fragment>
        ${depthFS}
        ${common}
        uniform float opacity;
        void main(){
          vec4 diffuseColor=vec4(1.,1.,1.,opacity);
          ${coverage}
          // Do not let a negligible edge take the slot from a solid hair.
          if(diffuseColor.a<.01)discard;
          gl_FragColor=vec4(float(vFiberID%256),float((vFiberID/256)%256),float(vFiberID/65536),255.)/255.;
        }`
    })
    mask.uniforms.opacity={value:material.opacity}
    mask.onBeforeCompile=compileVertex
    mask.customProgramCacheKey=()=>'fiber-depth'
    if(mesh.userData.fiberLayer==='brow'){
      // RG8 holds the product of high- and native-resolution transmittance
      // respectively. Both come from the same posed geometry and are
      // independent of draw order.
      filter=new T.ShaderMaterial({
        name:'Brow optical coverage',vertexColors:true,side:T.DoubleSide,
        transparent:true,depthTest:false,depthWrite:false,toneMapped:false,
        blending:T.CustomBlending,blendSrc:T.DstColorFactor,blendDst:T.ZeroFactor,
        defines:{...material.defines,FIBER_DEPTH:1},
        vertexShader:T.ShaderLib.standard.vertexShader,
        fragmentShader:`
          #include <common>
          #include <color_pars_fragment>
          ${depthFS}
          ${common}
          uniform float opacity;
          void main(){
            vec4 diffuseColor=vec4(1.,1.,1.,opacity);
            ${coverage}
            float center=saturate(fiberCDF(3.*(radius-radial))+fiberCDF(3.*(radius+radial))-1.);
            center*=saturate(fiberCDF(3.*startDist)+fiberCDF(3.*endDist)-1.);
            float fine=diffuseColor.a*center/max(weight,.00001);
            gl_FragColor=vec4(1.-fine,1.-diffuseColor.a,1.,1.);
          }`
      })
      filter.uniforms.opacity={value:material.opacity}
      filter.onBeforeCompile=compileVertex
      filter.customProgramCacheKey=()=>'fiber-coverage'
    }
    rear=material.clone()
    rear.original=material
    rear.name='Facial fibers behind nearest'
    rear.defines=material.defines
    rear.onBeforeCompile=material.onBeforeCompile
    rear.customProgramCacheKey=material.customProgramCacheKey
  }
  return (renderer,scene,camera,geometry,material,group)=>{
    u.fiberPass.value=0
    u.fiberResolve.value=0
    const {z:w,w:h}=u.fiberViewport.value
    if(u.quality==='low'&&u.fiberDebug.value!==4){
      if(owner)dispose()
      return
    }
    if(!renderer.isWebGLRenderer||!geometry.drawRange.count||u.fiberShadowOnly.value||
      u.fiberDebug.value===1||u.fiberFade.value>=1||w<1||h<1||
      w*h>8388608||Math.max(w,h)>renderer.capabilities.maxTextureSize||camera.isArrayCamera)return
    // Blending order changes color by the product of both opacities.
    // Keep the native path where even a full-width intersection is tiny.
    const px=projectedScale(mesh,camera,h)
    const layer=mesh.userData.fiberLayer
    const threshold=layer==='fuzz'?24:layer==='brow'?2.5:layer==='lash'?4:6
    if(u.fiberDebug.value!==4&&px<threshold*(u.quality==='high'?.55:1))return
    setup(renderer,material)
    target.setSize(w,h)
    const saved=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
    const gl=renderer.getContext()
    try{
      renderer.state.buffers.color.setMask(true)
      const window=filter&&px>4&&browWindow(mesh,camera,u.pose&&u.browBox,w,h)
      // RG8 at 3x, bounded to 36 MB even on a high-DPI monitor.
      if(window&&window.z>0&&window.w>0&&window.z*window.w<=2000000&&
         3*Math.max(w,h)<=renderer.capabilities.maxTextureSize){
        through??=new T.WebGLRenderTarget(1,1,{format:T.RGFormat,depthBuffer:false})
        through.setSize(3*window.z,3*window.w)
        through.viewport.set(-3*window.x,-3*window.y,3*w,3*h)
        u.fiberOrigin.value.set(window.x,window.y)
        renderer.setRenderTarget(through)
        gl.clearBufferfv(gl.COLOR,0,white)
        filter.uniforms.opacity.value=material.opacity
        renderer.renderBufferDirect(camera,scene,geometry,filter,mesh,group)
        u.fiberThrough.value=through.texture
        u.fiberResolve.value=T.MathUtils.smoothstep(px,4,7)
      }
      renderer.setRenderTarget(target)
      renderer.state.buffers.depth.setMask(true)
      gl.clearBufferfv(gl.COLOR,0,clear)
      gl.clearBufferfv(gl.DEPTH,0,renderer.capabilities.reversedDepthBuffer?clear:near)
      mask.uniforms.opacity.value=material.opacity
      renderer.renderBufferDirect(camera,scene,geometry,mask,mesh,group)
    }finally{
      renderer.setRenderTarget(saved,face,level)
    }
    rear.roughness=material.roughness
    rear.metalness=material.metalness
    rear.opacity=material.opacity
    u.fiberFront.value=target.texture
    u.fiberPass.value=1
    renderer.renderBufferDirect(camera,scene,geometry,rear,mesh,group)
    u.fiberPass.value=2
  }
}

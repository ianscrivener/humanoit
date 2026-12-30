import * as T from 'three'
import {fabricGLSL} from './fabric.js'
import {groomVisibility} from './fiber-occlusion.js'
import {bakeFaceGroom,compositeGroom} from './fiber-maps.js'

// Pack the two UDIMs side by side. Rendering in UV space keeps the procedural
// face, cloth cuts, pigment and tailoring seams attached after skinning.
export function expandAttribute(src,ids){
  const count=src.itemSize
  const out=new src.array.constructor(ids.length*count)
  for(let i=0,d=0;i<ids.length;i++){
    const s=ids[i]*count
    for(let j=0;j<count;j++)out[d++]=src.array[s+j]
  }
  return new T.BufferAttribute(out,count,src.normalized)
}
export function exportGeometry(figure){
  const {body:b,geometry:g}=figure
  const out=new T.BufferGeometry(),map=b.baseIndex
  out.setIndex(new T.BufferAttribute(b.indices.slice(),1))
  out.setAttribute('position',expandAttribute(g.attributes.position,map))
  out.setAttribute('normal',expandAttribute(figure.exportNormals(),map))
  const uv=Float32Array.from(b.nativeOnly?b.uv:b.tileUV??b.uv)
  if(b.tileUV)out.setAttribute('uv1',new T.BufferAttribute(b.uv.slice(),2))
  if(!b.tileUV&&b.uvTiles?.length>1)for(let i=0;i<uv.length;i+=2)uv[i]/=b.uvTiles.length
  out.setAttribute('uv',new T.BufferAttribute(uv,2))
  return out
}
// Grow each chart through empty texels only, simultaneously on all channels.
// A queue avoids rescanning millions of texels for each level of padding.
export function dilate(layers,w,h,levels){
  const n=w*h,src=new Uint32Array(layers[0].buffer)
  const arrays=layers.map(a=>new Uint32Array(a.buffer))
  const queue=new Int32Array(n)
  let head=0,tail=0
  for(let i=0;i<n;i++){
    if(!src[i])continue
    if(i>=w&&!src[i-w]||i<n-w&&!src[i+w]||i%w!==0&&!src[i-1]||i%w<w-1&&!src[i+1])queue[tail++]=i
  }
  function copy(i,j){
    if(src[j])return
    for(const a of arrays)a[j]=a[i]
    queue[tail++]=j
  }
  for(let iter=0;iter<levels&&head<tail;iter++){
    const end=tail
    while(head<end){
      const i=queue[head++]
      if(i>=w)copy(i,i-w)
      if(i<n-w)copy(i,i+w)
      if(i%w)copy(i,i-1)
      if(i%w<w-1)copy(i,i+1)
    }
  }
}
function materialMap(pixels,w,h,name,srgb=false){
  const tex=new T.DataTexture(pixels,w,h)
  tex.name=name
  tex.colorSpace=srgb?T.SRGBColorSpace:T.NoColorSpace
  tex.magFilter=T.LinearFilter;tex.minFilter=T.LinearMipMapLinearFilter
  tex.generateMipmaps=true;tex.needsUpdate=true
  return tex
}
function hasApertureMask(features){
  if(!features)return false
  for(let i=0;i<features.count;i++)if(features.getY(i)>0)return true
  return false
}
export function bakeOutfit(stage,geometry,resolution=2048,{tile=null,onGroom,projection,preview=false,expressionAtlas}={}){
  const {figure,renderer}=stage,{surface,body}=figure
  if(surface.overrides?.pending)throw Error('Skin maps are still loading. Retry the export when the preview is ready.')
  const motion=!preview&&tile===0&&stage.look.faceFidelity&&surface.motion?.active
  const mode=stage.look.shade
  const tiles=body.uvTiles?.length??1
  const single=tile!==null
  const aperture=stage.look.faceFidelity===true&&mode==='studio'
    &&stage.look.renderStyle!=='anime'&&(!single||preview&&tile===0)
    &&hasApertureMask(surface.attributes.features)
  const h=Math.min(resolution,Math.floor(renderer.capabilities.maxTextureSize/tiles)),w=single?h:h*tiles
  const visibility=mode==='studio'&&tile!==1&&figure.portrait?.face&&groomVisibility(figure,geometry,stage.look,!single)
  const uvMesh=geometry.clone()
  if(visibility)uvMesh.setAttribute('fiberAccess',new T.BufferAttribute(visibility,1))
  if(body.tileUV)uvMesh.setAttribute('paintUV',new T.BufferAttribute(body.tileUV,2))
  for(const [key,attr] of Object.entries(surface.attributes))uvMesh.setAttribute(key,expandAttribute(attr,body.baseIndex))
  if(body.lining)for(let i=0;i<body.lining.length;i++)uvMesh.attributes.optics.setZ(i,body.lining[i])
  const uniforms={...surface.uniforms,bakeOutput:{value:0},separateMaps:{value:single},bakeTile:{value:new T.Vector2(single?tiles:1,tile??0)},clayMode:{value:mode==='clay'?1:0}}
  uniforms.bakeAperture={value:aperture}
  uniforms.faceTile={value:tile===0&&stage.look.faceFidelity===true}
  uniforms.groomPreview={value:preview}
  if(stage.look.faceFidelity&&stage.look.fiberOutput==='none'){
    const tint=figure.portrait?.bareTint?.()
    if(tint)uvMesh.setAttribute('pigment',expandAttribute(new T.BufferAttribute(tint,3),body.baseIndex))
    uniforms.lashShadow={value:0}
  }
  const mat=new T.ShaderMaterial({
    defines:tile!==1&&uniforms.customFaceChroma?.value.y>0?{FACE_CHROMA_MAP:1}:{},
    uniforms,depthTest:false,depthWrite:false,side:T.DoubleSide,
    vertexShader:(visibility?'attribute float fiberAccess;\n':'')+(body.tileUV?'attribute vec2 paintUV;\n':'')+surface.attrs+`
      uniform vec2 bakeTile;
      varying vec3 surfaceP;
      varying vec3 surfaceN;
      varying float vFiberAccess;
      void main(){
        `+(body.tileUV?surface.assign.replace('vTileUV=uv;','vTileUV=paintUV;'):surface.assign)+`
        surfaceP=position;
        surfaceN=normal;
        vFiberAccess=`+(visibility?'fiberAccess':'1.')+`;
        gl_Position=vec4(2.*vec2(uv.x*bakeTile.x-bakeTile.y,uv.y)-1.,0.,1.);
      }`,
    fragmentShader:'#include <common>\n'+fabricGLSL+`
      varying vec3 surfaceP;
      varying vec3 surfaceN;
      varying float vFiberAccess;
      uniform int bakeOutput;
      uniform bool separateMaps,bakeAperture,faceTile,groomPreview;
      void main(){
        // glTF occlusion attenuates ambient light only. Retain the local
        // aperture response in the portable surface too, so a direct fill
        // cannot reach the back of the nasal cavity. Separate authoring
        // maps keep their original pigment and independent AO channels.
        float nose=bakeAperture?nasalRegion(vForm,vShade.x)*(1.-customFace.x):0.;
        SurfaceInfo s=surfaceAt(.82,nose);
        float access=nasalAccess(s.occlusion);
        if(bakeOutput==0||bakeOutput==6){
          vec3 color=separateMaps?s.baseColor:s.albedo;
          color*=mix(1.,nasalAperture(access),nose);
          gl_FragColor=sRGBTransferOETF(vec4(max(color,vec3(0.)),1.));
          if(bakeOutput==6)gl_FragColor.a=(1.+254.*smoothstep(-.005,.005,vForm.x))/255.;
        }else if(bakeOutput==1){
          float r=mix(s.skinRough,.77,s.cloth)-s.stocking*.117+s.micro*.16;
          r=mix(r,max(r,.92),nose*(1.-access)*(1.-customFace.z));
          // The preview compares real-time fiber shadows on the clean
          // material against baked visibility. Carry the latter in alpha
          // until the two roughness buffers separate on the CPU.
          float ambient=mix(1.,access,nose);
          if(!separateMaps)ambient*=vFiberAccess;
          gl_FragColor=vec4(ambient,clamp(mix(r,.63,clayMode),.1,1.),s.paint.metal*(1.-s.cloth)*(1.-s.stocking)*(1.-clayMode),groomPreview?vFiberAccess:1.);
        }else if(bakeOutput==4){
          gl_FragColor=vec4(s.motionColorDelta*.5+.5,1.);
        }else if(bakeOutput==5){
          gl_FragColor=vec4(s.motionSlope*.4+.5,s.motionMask,1.);
        }else if(bakeOutput==3){
          // Only the body needs a garment mask. On the face the spare
          // channel holds the combined AO next to the clean skin AO.
          gl_FragColor=vec4(s.occlusion,s.cavity,faceTile?s.occlusion*vFiberAccess:max(s.cloth,s.stocking),1.);
        }else{
          // dFdx and dFdy now span the atlas U/V axes. Convert the physical
          // gradient to the orthonormal tangent space used by glTF viewers.
          vec3 dx=dFdx(surfaceP),dy=dFdy(surfaceP),n=normalize(surfaceN);
          vec3 t=normalize(dx-n*dot(dx,n));
          vec3 b=normalize(cross(n,t))*sign(dot(cross(n,t),dy));
          float skin=(1.-s.cloth)*(1.-s.stocking)*(1.-clayMode);
          float bump=.00042*s.seam+.000065*s.micro+.000105*skin*s.pores;
          bump+=skin*s.calf.x;
          vec3 slope=skin*s.relief.slope;
          float strain=lipSlopeGain(vForm,dx,dy);
          float u=dFdx(bump)*strain+dot(slope,dFdx(vForm));
          float v=dFdy(bump)*strain+dot(slope,dFdy(vForm));
          float x=u/max(dot(dx,t),.000001);
          float y=(v-dot(dy,t)*x)/max(dot(dy,b),.000001);
          vec3 result=normalize(vec3(clamp(-vec2(x,y),vec2(-1.4),vec2(1.4)),1.));
          result=blendSurfaceNormal(result,s.mapped.ts,s.mapped.clothDirection,vec3(0.,0.,1.),s.mapped,skin,s.cloth*(1.-clayMode));
          gl_FragColor=vec4(result*.5+.5,1.);
          if(bakeOutput==7)gl_FragColor=vec4(result.xy*.5+.5,clamp(s.skinRough,.1,1.),s.motionMask);
        }
      }`
  })
  const mesh=new T.Mesh(uvMesh,mat),camera=new T.Camera()
  mesh.frustumCulled=false
  const prev=renderer.getRenderTarget(),alpha=renderer.getClearAlpha(),color=renderer.getClearColor(new T.Color())
  const target=new T.WebGLRenderTarget(w,h,{depthBuffer:false,stencilBuffer:false})
  const maps=[]
  try{
    renderer.setRenderTarget(target)
    renderer.setClearColor(0,0)
    for(let k=0;k<(motion?6:single&&!preview?4:3);k++){
      uniforms.bakeOutput.value=k;mat.uniformsNeedUpdate=true
      renderer.render(mesh,camera)
      const pixels=new Uint8Array(w*h*4)
      renderer.readRenderTargetPixels(target,0,0,w,h,pixels)
      let populated=0
      for(let j=3;j<pixels.length;j+=256)if(pixels[j])populated++
      if(populated<w*h/1600)throw Error('The graphics device could not bake the material atlas.')
      maps.push(pixels)
    }
    expressionAtlas?.bake(renderer,mesh,camera,dilate)
  }finally{
    renderer.setRenderTarget(prev)
    renderer.setClearColor(color,alpha)
    uvMesh.dispose();mat.dispose();target.dispose()
  }
  const padding=Math.ceil(h/185)
  const groom=tile===1?null:bakeFaceGroom(stage,geometry,h,!single,preview?projection:undefined)
  let composite
  if(groom){
    onGroom?.(groom.descriptor)
    if(!single)compositeGroom(groom,maps,w)
    else if(preview||['both','bake','hybrid'].includes(groom.settings.fiberOutput)){
      composite=[maps[0].slice(),maps[1].slice()]
      if(preview&&visibility){
        const combined=composite[1]
        for(let i=0;i<combined.length;i+=4)if(combined[i+3]){
          combined[i]=Math.round(combined[i]*combined[i+3]/255)
          maps[1][i+3]=combined[i+3]=255
        }
      }
      compositeGroom(groom,composite,w)
      dilate(composite,w,h,padding)
    }
  }
  dilate(maps,w,h,padding)
  if(single)return {maps,w,h,groom,composite,motion}
  const [albedo,roughness,normal]=maps
  const map=materialMap(albedo,w,h,'Surface color',true)
  const roughnessMap=materialMap(roughness,w,h,'Surface roughness')
  const normalMap=materialMap(normal,w,h,'Surface normal')
  return new T.MeshStandardMaterial({map,normalMap,roughnessMap,aoMap:aperture?roughnessMap:null,metalnessMap:roughnessMap,roughness:1,metalness:surface.makeup?.enabled?1:0,name:'Character surface'})
}

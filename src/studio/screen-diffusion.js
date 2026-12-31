import {suspendSceneBackground} from './ground-projection.js'
import * as T from 'three'
import {materialSource,materialVariants} from './material-variants.js'

// Capture just the diffuse contribution of the two body materials. All other
// geometry still occludes it through the beauty depth buffer. This avoids a
// second MRT output on every unrelated hair, garment and overlay shader.
export function diffuseReceivers(split=false){
  const layers=new Map()
  const variants=materialVariants(shader=>{
    const at='#include <opaque_fragment>'
    if(!shader.fragmentShader.includes(at))throw Error('Missing studio skin output')
    // Split the local scattering albedo into entry and exit factors. Only
    // the receiver variant writes an extra attachment. The beauty program
    // and its sharp reflection lobes are the same on both sides of the test.
    if(split)shader.fragmentShader='layout(location = 1) out highp vec4 dermisExit;\n'+shader.fragmentShader
    shader.fragmentShader=shader.fragmentShader.replace(at,split?`
      vec3 exitPigment=pow(clamp(material.diffuseColor,vec3(.012),vec3(1.)),vec3(.76));
      dermisExit=vec4(exitPigment,1.);
      gl_FragColor=vec4(totalDiffuse/exitPigment,skinLight.z>.5?0.:clamp(skinWeight,0.,1.));
      return;`:`
      gl_FragColor=vec4(totalDiffuse,skinLight.z>.5?0.:clamp(skinWeight,0.,1.));
      return;`)
  })
  function prepare(scene,figure,other){
    variants.begin()
    scene.traverseVisible(node=>{
      if(!node.material)return
      const source=node===figure.mesh?figure:node===other?.mesh?other:null
      if(source&&materialSource(node.material)===source.surface.material){
        variants.bind(node,()=> split?'screen-dermis':'screen-diffuse')
      }else{
        layers.set(node,node.layers.mask)
        node.layers.mask=0
      }
    })
    variants.sweep()
  }
  function restore(){
    variants.restore()
    for(const [object,mask] of layers)object.layers.mask=mask
    layers.clear()
  }
  return {prepare,restore,dispose(){restore();variants.dispose()}}
}

// The depth texture is nonlinear in perspective. Convert it back to metres
// before testing each tap. Widths describe world space, so scattering stays
// attached to the model when zooming or switching to an orthographic lens.
const fragment=`
varying vec2 st;
uniform sampler2D source,original,skin,skinDepth,sceneDepth,shallow;
uniform sampler2D exitLayer;
uniform bool dermisSplit;
uniform vec4 projection;
uniform vec2 axis;
uniform float radius,amount,pixelSize;
uniform bool perspective,deep,finish,displaySpace;
float distanceToEye(float raw){
  float z=2.*raw-1.;
  return perspective?projection.w/min(-1.e-8,z+projection.z):(projection.w-z)/projection.z;
}
float visibleSkin(vec2 uv){
  float a=texture2D(skinDepth,uv).r,b=texture2D(sceneDepth,uv).r;
  if(a>=1.||b>=1.)return 0.;
  // Reduced lighting grids can sample a slightly
  // different point on the same sloped triangle. Allow one projected pixel.
  float d=distanceToEye(a);
  float tolerance=min(.001,pixelSize*(perspective?max(.001,d):1.));
  if(abs(a-b)>.00000018 && abs(d-distanceToEye(b))>tolerance)return 0.;
  return texture2D(skin,uv).a;
}
// The XR-style display attachment uses an unencoded colour buffer. Avoid a
// platform-dependent multisample sRGB blit. Smooth only high-contrast edges
// on its final resolve, leaving the normal direct canvas MSAA untouched.
vec4 edgeResolve(vec4 color){
  vec2 pixel=1./vec2(textureSize(original,0));
  vec4 avg=(texture2D(original,st+vec2(pixel.x,0.))+texture2D(original,st-vec2(pixel.x,0.))+
    texture2D(original,st+vec2(0.,pixel.y))+texture2D(original,st-vec2(0.,pixel.y)))*.25;
  float edge=abs(color.a-avg.a)+abs(dot(color.rgb-avg.rgb,vec3(.2126,.7152,.0722)));
  return mix(color,avg,.37*smoothstep(.045,.21,edge));
}
void main(){
  float coverage=visibleSkin(st);
  vec4 base=finish?texture2D(original,st):texture2D(source,st);
  if(finish&&displaySpace)base=edgeResolve(base);
  if(coverage<=0.){ gl_FragColor=base; return; }
  float depth=distanceToEye(texture2D(skinDepth,st).r);
  vec2 pixelRadius=axis*.5*projection.xy*radius/(perspective?max(.001,depth):1.);
  vec3 sum=texture2D(source,st).rgb;
  float total=1.;
  for(int i=-3;i<=3;i++){
    if(i==0)continue;
    float u=float(i)*.8;
    vec2 tap=st+u*pixelRadius;
    float dz=distanceToEye(texture2D(skinDepth,tap).r)-depth;
    // Reject the far side of a toe gap even when both samples are skin.
    float weight=exp(-.5*u*u)*visibleSkin(tap)*(1.-smoothstep(radius,3.2*radius,abs(dz)));
    sum+=weight*texture2D(source,tap).rgb;
    total+=weight;
  }
  sum/=total;
  if(!finish){ gl_FragColor=vec4(sum,coverage); return; }
  vec3 diffuse=texture2D(skin,st).rgb;
  vec3 nearLight=deep?texture2D(shallow,st).rgb:sum;
  vec3 shift=(nearLight-diffuse)*vec3(.45,.35,.24);
  if(deep)shift+=(sum-diffuse)*vec3(.34,.105,.048);
  if(dermisSplit){
    // Resolve at the original surface location. Entry pigment, lighting,
    // and shadowing travel. Exit pigment never crosses a texel boundary.
    vec3 pigment=texture2D(exitLayer,st).rgb;
    diffuse*=pigment;
    shift*=pigment;
  }
  // Apply only the diffuse difference. Preserve high-frequency reflections,
  // premultiplied transparency and the independent nail plate highlights.
  vec3 rgb=displaySpace?sRGBTransferEOTF(base).rgb:base.rgb;
  vec3 through=clamp((rgb+.003)/(diffuse+.003),0.,1.);
  rgb=max(vec3(0.),rgb+shift*through*(amount*coverage*base.a));
  gl_FragColor=displaySpace?sRGBTransferOETF(vec4(rgb,base.a)):vec4(rgb,base.a);
}`

export function screenDiffusion(renderer,target,shader,pass){
  let receivers=diffuseReceivers(),skin=target(true),split=false
  const horizontal=target(),shallow=target(),combined=target()
  // Match transparent blending in the ordinary, display-referred viewport.
  const display=new T.WebGLRenderTarget(1,1,{colorSpace:renderer.outputColorSpace,
    depthTexture:new T.DepthTexture(1,1,T.UnsignedIntType)})
  display.isXRRenderTarget=true
  const material=shader(fragment,{
    source:null,original:null,skin:null,skinDepth:null,sceneDepth:null,shallow:null,
    exitLayer:null,dermisSplit:false,
    axis:new T.Vector2(),projection:new T.Vector4(),radius:0,amount:0,pixelSize:0,perspective:true,
    deep:false,finish:false,displaySpace:false
  })
  const u=material.uniforms
  let capturing=false
  function draw(scene,camera,frame,settings){
    // Diffusion never requires a full-resolution 24 MP lighting buffer.
    const scale=Math.min(1,Math.sqrt(4e6/(frame.width*frame.height)))
    const w=Math.ceil(frame.width*scale),h=Math.ceil(frame.height*scale)
    const deep=settings.deepDiffusion===true
    const next=settings.dermisSplit===true
    if(split!==next){
      receivers.dispose()
      skin.dispose()
      split=next
      receivers=diffuseReceivers(split)
      skin=target(true,split?2:1)
      if(split&&skin.textures.length!==2)throw Error('Pigment separation requires two receiver targets')
    }
    skin.setSize(w,h)
    horizontal.setSize(w,h)
    shallow.setSize(deep?w:1,deep?h:1)
    if(frame===display)combined.setSize(1,1)
    else{display.setSize(1,1);combined.setSize(frame.width,frame.height)}
    renderer.setRenderTarget(skin)
    capturing=true
    // A skybox must not contribute color/coverage to the skin-only pass.
    const restoreBackground=suspendSceneBackground(scene)
    try{renderer.render(scene,camera)}
    finally{restoreBackground();capturing=false;receivers.restore()}
    const p=camera.projectionMatrix.elements
    u.projection.value.set(p[0],p[5],p[10],p[14])
    u.perspective.value=!!camera.isPerspectiveCamera
    u.pixelSize.value=scale<1?2/(p[5]*h):0
    u.displaySpace.value=frame===display
    u.skin.value=skin.texture
    u.dermisSplit.value=split
    u.exitLayer.value=split?skin.textures[1]:null
    u.original.value=frame.texture
    u.skinDepth.value=skin.depthTexture
    u.sceneDepth.value=frame.depthTexture
    u.amount.value=settings.diffusion*.01
    function blur(source,radius,wide){
      u.deep.value=wide
      u.radius.value=radius
      u.shallow.value=wide?shallow.texture:null
      u.source.value=source
      u.finish.value=false
      u.axis.value.set(1,0)
      pass(material,horizontal)
      u.source.value=horizontal.texture
      u.axis.value.set(0,1)
      const finish=wide||!deep
      u.finish.value=finish
      pass(material,finish?(frame===display?null:combined):shallow)
    }
    blur(skin.texture,.00047,false)
    if(deep)blur(shallow.texture,.00165,true)
    return combined.texture
  }
  function dispose(){
    for(const resource of [receivers,skin,horizontal,shallow,combined,display,material])resource.dispose()
  }
  return {draw,display,dispose,get capture(){return capturing?receivers:null}}
}

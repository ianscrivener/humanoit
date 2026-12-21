// Standalone Three.js WebGL 2 adapter for a Humanoit animation GLB.
// Bind after any multi-weight material adapter and before the first draw.
// const skin = await bindFaceSkin(gltf)
// skin() reads morphs. skin(weights) uses expression names. For a sampled
// performance call skin.at(clip.name, action.time) after the mixer update.
import {DataArrayTexture,LinearFilter,LinearMipmapLinearFilter,Vector2} from 'three'

const unit=x=>Number.isFinite(x)?Math.max(0,Math.min(1,x)):0
const supported=['raise','frown','squint','smile','sneer','purse','open','combined','depress']
const installed=new WeakSet()

export function skinResponse(input,side){
  const v=name=>unit(input?.[name+side])
  const smile=Math.max(v('mouthSmile'),.58*v('mouthDimple'))
  return {
    raise:Math.max(unit(input?.browInnerUp),v('browOuterUp')),
    frown:v('browDown'),
    squint:Math.max(v('eyeSquint'),v('cheekSquint'),.36*v('eyeBlink')),
    smile,sneer:Math.max(v('noseSneer'),.62*v('mouthUpperUp')),
    purse:Math.max(unit(input?.mouthPucker),.7*unit(input?.mouthFunnel)),
    open:unit(input?.jawOpen),combined:smile*v('eyeSquint'),depress:v('mouthFrown')
  }
}

const invalid=()=>{throw Error('Invalid expression material atlas.')}
async function unpack(buffer,n,target){
  if(!Number.isInteger(n)||n<1||n>buffer.byteLength||buffer.byteLength-n>3)invalid()
  const reader=new Blob([buffer.slice(0,n)]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  let offset=0
  try{
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      if(offset+value.length>target.length)invalid()
      target.set(value,offset)
      offset+=value.length
    }
    if(offset!==target.length)invalid()
  }finally{await reader.cancel()}
}

async function atlas(parser,info){
  const {actions,size,tracks}=info
  if(!Number.isInteger(size)||size<128||size>512||!Array.isArray(actions)||!actions.length||
     actions.length>supported.length||!Array.isArray(tracks)||tracks.length>8)invalid()
  const stride=8*size*size,data=new Uint8Array(stride*actions.length)
  const names=[],clips=new Map()
  function read(view){
    if(!Number.isInteger(view)||view<0||view>=parser.json.bufferViews.length)invalid()
    return parser.getDependency('bufferView',view)
  }
  for(const {name,view,bytes} of actions){
    if(!supported.includes(name)||names.includes(name))invalid()
    const i=names.length*stride
    await unpack(await read(view),bytes,data.subarray(i,i+stride))
    names.push(name)
  }
  for(const {view,count,name} of tracks){
    if(!Number.isInteger(count)||count<1||count>5500||typeof name!=='string'||clips.has(name))invalid()
    const array=new Float32Array(await read(view))
    if(array.length!==count*(1+2*names.length)||!array.every(Number.isFinite))invalid()
    for(let i=1;i<count;i++)if(array[i]<=array[i-1])invalid()
    clips.set(name,{times:array.subarray(0,count),values:array.subarray(count)})
  }
  const texture=new DataArrayTexture(data,size,size,2*names.length)
  texture.magFilter=LinearFilter
  texture.minFilter=LinearMipmapLinearFilter
  texture.generateMipmaps=true
  texture.needsUpdate=true
  return {names,texture,clips}
}

// Decode signed, companded changes. The atlas stores the resulting coverage
// with the detail for inspection. It is already applied to every delta.
const header=`
uniform highp sampler2DArray skinResponses;
uniform vec2 skinWeights[9];
uniform int skinCount;
uniform vec2 skinDetails;
uniform float skinInspect;
vec3 skinChange(vec3 value){
  vec3 s=(255.*value-128.)/127.;
  return s*abs(s);
}
`
const applyColor=`
  vec3 skinRGB=vec3(0.),skinDetail=vec3(0.);
  float skinMask=0.;
  vec2 skinUV=vMapUv*vec2(2.,1.);
  vec2 skinDx=dFdx(skinUV),skinDy=dFdy(skinUV);
  if(skinUV.x<1.){
    for(int i=0;i<skinCount;i++){
      vec2 weight=skinWeights[i];
      if(max(weight.x,weight.y)<=0.)continue;
      vec4 colorLayer=textureGrad(skinResponses,vec3(skinUV,float(i*2)),skinDx,skinDy);
      vec4 detailLayer=textureGrad(skinResponses,vec3(skinUV,float(i*2+1)),skinDx,skinDy);
      if(detailLayer.a<=0.)continue;
      float left=clamp(colorLayer.a/detailLayer.a,0.,1.);
      float amount=mix(weight.y,weight.x,left);
      skinRGB+=amount*skinChange(colorLayer.rgb);
      skinDetail+=amount*skinChange(detailLayer.rgb);
      skinMask=max(skinMask,amount*detailLayer.a);
    }
  }
  skinDetail*=skinDetails.y;
  if(skinDetails.x>0.&&dot(skinRGB,skinRGB)>1.e-10){
    vec3 c=sRGBTransferOETF(diffuseColor).rgb+skinRGB*skinDetails.x;
    diffuseColor.rgb=sRGBTransferEOTF(vec4(clamp(c,0.,1.),1.)).rgb;
  }
`
const applyNormal=`
  #ifdef USE_NORMALMAP_TANGENTSPACE
    if(dot(skinDetail.xy,skinDetail.xy)>1.e-10){
      vec3 baseN=texture2D(normalMap,vNormalMapUv).xyz*2.-1.;
      vec2 xy=baseN.xy+2.*skinDetail.xy;
      float z=sqrt(max(.001,dot(baseN,baseN)-dot(xy,xy)));
      normal=normalize(tbn*vec3(xy*normalScale,z));
    }
  #endif
`

function install(material,uniforms){
  const compile=material.onBeforeCompile,cache=material.customProgramCacheKey
  const key=cache.call(material)
  material.onBeforeCompile=function(shader,renderer){
    compile.call(this,shader,renderer)
    Object.assign(shader.uniforms,uniforms)
    const after=(chunk,code)=>{
      const token='#include <'+chunk+'>'
      if(!shader.fragmentShader.includes(token))throw Error('Missing Three.js material chunk '+chunk)
      shader.fragmentShader=shader.fragmentShader.replace(token,token+'\n'+code)
    }
    after('map_fragment',applyColor)
    after('roughnessmap_fragment','roughnessFactor=clamp(roughnessFactor+skinDetail.z,0.,1.);')
    after('normal_fragment_maps',applyNormal)
    after('opaque_fragment','if(skinInspect>0.)gl_FragColor.rgb=vec3(skinMask);')
    shader.fragmentShader=header+shader.fragmentShader
  }
  material.customProgramCacheKey=()=>key+'|humanoit-skin-1'
  material.needsUpdate=true
  return ()=>{
    material.onBeforeCompile=compile
    material.customProgramCacheKey=cache
    material.needsUpdate=true
  }
}

export async function bindFaceSkin(gltf){
  const {scene,parser}=gltf
  const info=parser?.json?.asset?.extras?.faceSkin
  if(info?.version!==1)throw Error('This GLB has no supported live expression materials.')
  let body,grid,mix
  scene.traverse(node=>{
    if(node.isMesh&&node.userData?.faceSkin===true)body=node
    grid??=node.userData?.ultrahuman?.poseGrid
    mix??=node.userData?.ultrahuman?.poseMix
  })
  const material=body?.material
  if(!material?.map||!material.normalMap||!material.roughnessMap)throw Error('Missing fitted body surface maps.')
  if(installed.has(material))throw Error('Expression materials are already bound.')
  installed.add(material)
  let maps
  try{maps=await atlas(parser,info)}catch(error){installed.delete(material);throw error}
  const {texture,clips,names}=maps
  const weights=Array.from({length:9},()=>new Vector2())
  const uniforms={skinResponses:{value:texture},skinWeights:{value:weights},skinCount:{value:names.length},
    skinDetails:{value:new Vector2(1,1)},skinInspect:{value:0}}
  const restore=install(material,uniforms)
  function morphs(){
    const w={}
    for(const [id,index] of Object.entries(body.morphTargetDictionary??{}))w[id]=unit(body.morphTargetInfluences?.[index])
    if(grid)for(const {name,u,v} of grid.targets){
      if(grid.inputs.includes(name))continue
      for(const [i,key] of grid.inputs.entries())w[key]=(w[key]??0)+(i?v:u)*(w[name]??0)
    }
    // Game rigs store a shared path through the mix plus residual shapes.
    if(mix?.samples?.length){
      const t=mix.samples.reduce((sum,name,i)=>sum+(w[name]??0)*(i+1),0)/mix.samples.length
      if(t)for(const [key,value] of Object.entries(mix.reference))w[key]=(w[key]??0)+t*value
    }
    return w
  }
  function update(input=morphs()){
    const left=skinResponse(input,'Left'),right=skinResponse(input,'Right')
    names.forEach((name,i)=>weights[i].set(left[name],right[name]))
  }
  update.at=(name,time)=>{
    const clip=clips.get(name)
    if(!clip||!Number.isFinite(time)){update({});return false}
    const {times,values}=clip
    let a=0,b=times.length-1
    while(b-a>1){
      const m=(a+b)>>1
      if(times[m]<=time)a=m
      else b=m
    }
    const t=unit((time-times[a])/(times[b]-times[a]))
    for(let i=0;i<names.length*2;i++){
      const x=values[2*names.length*a+i],y=values[2*names.length*b+i]
      weights[i>>1].setComponent(i%2,unit(x+t*(y-x)))
    }
    return true
  }
  update.detail=(color=1,normal=1)=>uniforms.skinDetails.value.set(unit(color),unit(normal))
  update.inspect=enabled=>{uniforms.skinInspect.value=enabled?1:0}
  update.actions=names.slice()
  update.clips=[...clips.keys()]
  let disposed=false
  update.dispose=()=>{
    if(disposed)return
    disposed=true
    restore()
    texture.dispose()
    installed.delete(material)
  }
  return update
}

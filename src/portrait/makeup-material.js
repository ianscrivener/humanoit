import * as T from 'three'
import {maskName,maskList,makeupGroups,makeupFor,hasMakeup,shiftFoundation,concealerEnabled,concealerColor} from './makeup.js'
import {nativeMask,nativeTiles} from '../character/direct.js'
import {authoredMask} from './mask-source.js'

// Share only the immutable pixels. Each portrait creates and disposes its
// own GPU textures so closing a preview cannot invalidate the editor.
const pending=new Map(),loaded=new Map()
const generate=nativeTiles?nativeMask:authoredMask
function prepareMask(id){
  if(loaded.has(id))return
  if(!pending.has(id)){
    const job=generate(id).then(mask=>{loaded.set(id,mask)})
    pending.set(id,job.finally(()=>pending.delete(id)))
  }
  return pending.get(id)
}
export const prepareMakeup=m=>Promise.all(maskList(m).map(prepareMask))
export const masksReady=m=>maskList(m).every(id=>loaded.has(id))

// Source views stay available to mask inspectors. Only the packed array
// is a GPU texture, so diagnostics count one binding instead of five.
function sourceView(id){
  const {data,size,channels}=loaded.get(id)
  return {image:{data,width:size,height:size,channels}}
}
// Six pigment channels share at most three RG slices. Keep each original
// texel (including the smaller foundation mask), scaling UV coordinates so
// filtering and the mip choice agree with the individual source samplers.
function packMasks(uniforms){
  const {paintMasks,paintSlices,paintScale}=uniforms
  const images=makeupGroups.map(g=>uniforms['paint'+g+'Mask'].value?.image)
  const size=Math.max(...images.map(m=>m?.width||0))
  const slices=new Map()
  for(const [i,m] of images.entries()){
    const key=Math.min(i,2)
    if(m&&!slices.has(key))slices.set(key,slices.size)
    paintSlices.value.setComponent(i,slices.get(key)??0)
    paintScale.value.setComponent(i,m?m.width/size:1)
  }
  const bytes=new Uint8Array(size*size*2*slices.size)
  for(const [i,m] of images.entries()){
    if(!m)continue
    const start=paintSlices.value.getComponent(i)*size*size*2
    const {data,width,channels}=m
    for(let y=0;y<width;y++){
      const row=start+y*size*2
      if(i<2&&channels===2)bytes.set(data.subarray(2*y*width,2*(y+1)*width),row)
      else{
        const src=y*width*channels,offset=row+(i===3?1:0)
        for(let x=0;x<width;x++)bytes[offset+2*x]=data[src+x*channels]
      }
    }
  }
  const map=new T.DataArrayTexture(bytes,size,size,slices.size)
  map.name='Makeup · pigments'
  map.format=T.RGFormat
  map.generateMipmaps=true
  map.minFilter=T.LinearMipmapLinearFilter;map.magFilter=T.LinearFilter
  map.anisotropy=4
  map.needsUpdate=true
  paintMasks.value?.dispose()
  paintMasks.value=map
}
export function makeupMaterial(){
  const uniforms={makeupOn:{value:false},paintShape:{value:new T.Vector2()},paintFlags:{value:new T.Vector4()},paintOpacity:{value:new T.Vector4()},
    paintFinish:{value:new T.Vector4()},paintExtra:{value:new T.Vector4()}}
  uniforms.paintMasks={value:null}
  uniforms.paintSlices={value:new T.Vector4()}
  uniforms.paintScale={value:new T.Vector4()}
  const active={}
  for(const key of ['Base','Conceal','Cheek','Primary','Secondary','Lip'])uniforms['paint'+key]={value:new T.Color()}
  for(const group of makeupGroups)uniforms['paint'+group+'Mask']={value:null}
  function dispose(){
    uniforms.paintMasks.value?.dispose()
    uniforms.paintMasks.value=null
    for(const group of makeupGroups){
      const slot=uniforms['paint'+group+'Mask']
      slot.value=null;active[group]=null
    }
  }
  function update(look){
    const m=look.creatorMakeup
    const fidelity=look.faceFidelity===true
    const use=look.shade==='studio'&&hasMakeup(m,fidelity)
    uniforms.makeupOn.value=use
    if(!use){
      if(!hasMakeup(m,fidelity))dispose()
      return
    }
    if(!masksReady(m))throw Error('Prepare makeup textures before showing this appearance.')
    const {Foundation:f,Blush:b,Eyes:e,Lips:l}=makeupFor(look)
    let changed=false
    for(const [i,g] of makeupGroups.entries()){
      const id=maskName(g,m[g],fidelity)
      uniforms.paintFlags.value.setComponent(i,id?1:0)
      if(id===active[g])continue
      changed=true
      const slot=uniforms['paint'+g+'Mask']
      slot.value=id?sourceView(id):null;active[g]=id
    }
    if(changed)packMasks(uniforms)
    const color=(key,v)=>uniforms['paint'+key].value.fromArray(v)
    color('Base',f.Color)
    color('Conceal',fidelity?concealerColor(f):shiftFoundation(f.Color,0,0,.17))
    color('Cheek',b.Color);color('Primary',e.PrimaryColor);color('Secondary',e.SecondaryColor);color('Lip',l.Color)
    uniforms.paintShape.value.set(e.Edge??.5,e.SecondaryStrength??1)
    uniforms.paintOpacity.value.set(f.bApplyFoundation?f.Intensity:0,e.Opacity,b.Intensity,l.Opacity)
    uniforms.paintFinish.value.set(f.Roughness,e.Roughness,b.Roughness,l.Roughness)
    const conceal=fidelity?concealerEnabled(f):f.bApplyFoundation
    const concealFinish=fidelity?(f.ConcealerRoughness??.6):.6
    uniforms.paintExtra.value.set(conceal?f.Concealer:0,e.Metalness,l.Metalness,concealFinish)
  }
  return {uniforms,dispose,update,get enabled(){return uniforms.makeupOn.value}}
}

// Eyes and foundation have separate primary and secondary coverage.
// Blush and lipstick occupy the red and green channels of their shared slice.
export const makeupGLSL=`
uniform bool makeupOn;
uniform vec2 paintShape;
uniform highp sampler2DArray paintMasks;
uniform vec4 paintSlices,paintScale;
uniform vec4 paintFlags,paintOpacity,paintFinish,paintExtra;
uniform vec3 paintBase,paintConceal,paintCheek,paintPrimary,paintSecondary,paintLip;
struct MakeupSample {float metal;float coverage;float specular;float fuzz;float undercoat;};
MakeupSample applyMakeup(inout vec3 base,inout float rough,float cavity){
  MakeupSample s=MakeupSample(0.,0.,.5,1.,rough);
  if(!makeupOn)return s;
  vec2 st=vec2(vNativeUV.x*2.,1.-vNativeUV.y);
  vec4 m=paintFlags*paintOpacity*(1.-step(.5,vNativeUV.x));
  vec2 foundation=texture(paintMasks,vec3(st*paintScale.x,paintSlices.x)).rg*vec2(m.x,paintExtra.x*paintFlags.x*(1.-step(.5,vNativeUV.x)));
  float cheek=texture(paintMasks,vec3(st*paintScale.z,paintSlices.z)).r*m.z;
  vec2 eyes=texture(paintMasks,vec3(st*paintScale.y,paintSlices.y)).rg;
  eyes=pow(eyes,vec2(exp2((paintShape.x-.5)*2.6)))*m.y;
  eyes.y*=paintShape.y;
  if(lipFilm.x>.5){
    // Composite the liner over the shadow BEFORE applying the eye-layer
    // opacity. Where masks overlap, one half-opacity pass stays half opaque.
    float secondary=eyes.y/max(.00001,m.y);
    eyes.x*=(1.-secondary)/max(.00001,1.-eyes.y);
  }
  float lip=texture(paintMasks,vec3(st*paintScale.w,paintSlices.w)).g*m.w;
  s.coverage=clamp(dot(foundation+eyes,vec2(1.))+cheek+lip,0.,1.);
  if(s.coverage<=0.)return s;
  base=mix(base,paintBase,foundation.x);
  base=mix(base,paintConceal,foundation.y);
  base=mix(base,paintCheek,cheek);
  base=mix(base,paintPrimary,eyes.x);
  base=mix(base,paintSecondary,eyes.y);
  base=mix(base,paintLip,lip);
  vec4 finish=paintFinish;
  if(lipFilm.x>.5)finish=clamp(finish,.12,.96);
  float r=mix(rough,finish.x,foundation.x);
  r=mix(r,paintExtra.w,foundation.y);
  r=mix(r,finish.z,cheek);
  r=mix(r,finish.y,eyes.x);
  r=mix(r,finish.y,eyes.y);
  // The browser has a single cavity channel. Preserve its concavity
  // response while the native multi-channel micro-cavity is unavailable.
  if(lipFilm.x<.5)r=mix(r,.8*r,1.-cavity);
  r=mix(r,finish.w,lip);
  // Coverage has already been applied to each finish. Avoid attenuating
  // the blended finish a second time, particularly for translucent blush.
  rough=lipFilm.x>.5?r:mix(rough,clamp(r,.2,.8),s.coverage);
  s.metal=mix(mix(0.,paintExtra.y,eyes.x),paintExtra.y,eyes.y);
  s.metal=mix(s.metal,paintExtra.z,lip);
  s.fuzz=(1.-foundation.x)*(1.-foundation.y)*(1.-cheek)*(1.-eyes.x)*(1.-eyes.y)*(1.-lip);
  if(lipFilm.x>.5)s.coverage=1.-s.fuzz;
  s.specular=mix(.5,min(.5,mix(.8*cavity,.8,lip)),s.coverage);
  return s;
}
// A narrow film sits on the exposed rolls, strongest just outside the wet
// line. A dry opaque lipstick replaces that finish, while translucent color
// leaves part of the oil highlight. Keep artist roughness overrides intact.
void lipstickFinish(inout SkinSample tissue,MakeupSample paint,vec3 p){
  if(lipFilm.x<.5||vLipBand.x<=0.||vLipBand.z<=0.)return;
  float d=abs(vLipBand.y);
  float roll=smoothstep(.016,.15,d)*(1.-smoothstep(.18,.71,d));
  float exposed=lipBorder(p)*vLipBand.z*(1.-smoothstep(.013,.025,abs(p.x)));
  // Keep the crest broken. The captured chart has independent controls,
  // while procedural alpha already carries the lip moisture setting.
  float beads=mix(tissue.fold.y,lipFilm.y,lipControls.y);
  float wet=roll*exposed*(.42*lipFilm.y+.58*beads)*(1.-customFace.z);
  // Only the unpainted fraction of the underlying finish is still visible.
  tissue.rough-=max(0.,paint.undercoat-.16)*wet*paint.fuzz;
  tissue.oil=mix(tissue.oil,.94,wet);
  tissue.fold.y=max(tissue.fold.y*(1.-customFace.z),wet)*paint.fuzz;
}`

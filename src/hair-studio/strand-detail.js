import * as T from 'three'
import {N,guides} from './curves.js'
import {rootDefaults,rootLength,rootPigmentGLSL} from './root-pigment.js'
import {guideWidth} from './guide-width.js'
import {densityGrid} from './locks/optics.js'
import {bakeStrandLight} from './strand-light.js'
import {fractions} from './strand-spans.js'

// Extra rows exist only in the draw call. The scissors, collision fields,
// motion textures and saved assets all keep their original knot indices.
const rowSize=40
export const detailDefaults={...rootDefaults,strandDepth:65,strandChroma:0,tipFullness:0,rootFade:0}

export function detailUniforms(){
  return {
    ...T.UniformsUtils.clone(T.UniformsLib.lights),
    orderedSpans:{value:null},fiberPath:{value:null},fiberInfo:{value:null},fiberShape:{value:null},
    extinction:{value:null},gridOrigin:{value:new T.Vector3()},gridScale:{value:1},
    rootLengths:{value:null},hasGuideWidths:{value:false},rootFeather:{value:.014},shadowDepth:{value:1},rootDye:{value:new T.Color()},
    chromaResponse:{value:new T.Vector2(0,1)},tipFullness:{value:0},rootFade:{value:0}
  }
}

// Two short rows share one sampler. Changing either property leaves every
// fitted path, motion sample, taper mask and lighting texture in place.
export function updateGuideFinish(u,groom,fine){
  u.hasGuideWidths.value=!!groom.guideWidths
  if(!fine&&!groom.guideWidths){
    u.rootLengths.value?.dispose()
    u.rootLengths.value=null
    return
  }
  const map=u.rootLengths.value??=new T.DataTexture(new Float32Array(2*guides),guides,2,T.RedFormat,T.FloatType)
  let changed=false
  const values=map.image.data
  for(let i=0;i<guides;i++){
    const length=fine?Math.fround(rootLength(groom,i)):0,width=Math.fround(guideWidth(groom,i))
    if(values[i]!==length||values[guides+i]!==width){
      values[i]=length
      values[guides+i]=width
      changed=true
    }
  }
  if(changed)map.needsUpdate=true
}

export function detailGeometry({out,ids,widths,times,shade,inner},dye,wispStart,u){
  const count=ids.length,rows=Math.ceil(count/rowSize),size=rowSize*rows
  const paths=new Float32Array(size*N*4)
  const shape=widths||times?new Float32Array(size*N*2):null
  const info=new Float32Array(size*4)
  for(let i=0;i<count;i++){
    info[i*4]=ids[i]
    info[i*4+1]=shade[i]
    info[i*4+2]=dye[ids[i]]
    let length=0
    for(let j=0;j<N;j++){
      const p=i*N+j,k=3*p,h=4*p
      const x=out[k],y=out[k+1],z=out[k+2]
      if(j)length+=Math.sqrt((x-out[k-3])**2+(y-out[k-2])**2+(z-out[k-1])**2)
      paths[h]=x;paths[h+1]=y;paths[h+2]=z;paths[h+3]=length
      if(shape){
        shape[2*p]=times?.[p]??j
        shape[2*p+1]=widths?Math.max(.001,widths[p]/255):1
      }
    }
    // Store total length for tapering. Its sign flags the extra layer
    // (authored undercoat or fine wisps), saving another texture lookup.
    info[i*4+3]=(widths?inner?.[i]:ids[i]>=wispStart)?-length:length
  }
  function map(data,width,format=T.RGBAFormat){
    const m=new T.DataTexture(data,width,rows,format,T.FloatType)
    m.needsUpdate=true
    return m
  }
  u.fiberPath.value=map(paths,rowSize*N)
  u.fiberInfo.value=map(info,rowSize)
  if(shape)u.fiberShape.value=map(shape,rowSize*N,T.RGFormat)
  // Same length-weighted optical depth as Hybrid. Sample the rest field
  // along the studio light, so changing lights doesn't require a new bake.
  // Reserve the motion guard cells here. Adding them only after motion
  // starts shifts the sampling grid at every coarse mip level.
  const field=densityGrid(out,{padding:2,minSize:32})
  const {w,h,l,ox,oy,oz,scale}=field
  const grid=new T.Data3DTexture(bakeStrandLight(field),w,h,l)
  grid.format=T.RGBAFormat
  // Strands still read level zero. Skin can sample a wider cone through
  // distant hair, using the same volume and texture unit.
  grid.magFilter=T.LinearFilter
  grid.minFilter=T.LinearMipmapLinearFilter
  grid.generateMipmaps=true
  grid.needsUpdate=true
  u.extinction.value=grid
  u.gridOrigin.value.set(ox,oy,oz)
  u.gridScale.value=scale

  const geometry=new T.InstancedBufferGeometry()
  geometry.setIndex([0,1,2,1,3,2])
  geometry.boundingBox=new T.Box3().setFromArray(out)
  geometry.boundingSphere=geometry.boundingBox.getBoundingSphere(new T.Sphere())
  return geometry
}

export function releaseDetail(u){
  for(const key of ['fiberPath','fiberInfo','fiberShape','extinction','rootLengths']){
    u[key].value?.dispose()
    u[key].value=null
  }
}

export const detailGLSL=`
#ifdef FINE_STRANDS
${rootPigmentGLSL}
uniform highp sampler3D extinction;
uniform highp usampler2D orderedSpans,spanIndices;
uniform sampler2D fiberPath,fiberInfo;
#ifdef FIBER_SHAPE
uniform sampler2D fiberShape;
#endif
uniform float gridScale,shadowDepth;
uniform float rootFeather,tipFullness,rootFade;
uniform vec2 chromaResponse;
uniform vec3 gridOrigin,rootDye;
vec4 strand;
float guideStep,fiberLength;
uint curveWord;
bool spatialSpan;
float accentWeight;
vec3 correction(int id){
  if(offsetMode==2)id=int(texelFetch(slotMap,ivec2(id%1024,id/1024),0).r)-1;
  if(id<0)return vec3(0.);
  return (floor(texelFetch(offsets,ivec2(id%1024,id/1024),0).xyz*255.+.5)-128.)*.001;
}

// Hermite interpolation with unit tangents rescaled to each chord. A very
// short last segment after trimming cannot inherit a long neighbor's slope.
void sampleFiber(out vec3 p,out vec3 axis,out float station,out float arc,out float fade){
  // Full-detail R32UI reads zero in G. The viewport can supply a fitted
  // bend in that channel without changing the source paths or guide IDs.
  int address=gl_InstanceID;
  if(textureSize(spanIndices,0).x>1)
    address=int(texelFetch(spanIndices,ivec2(address%1024,address/1024),0).r);
  uvec2 encoded=texelFetch(orderedSpans,ivec2(address%1024,address/1024),0).rg;
  int packedSpan=int(encoded.r&0x3fffffffu);
  spatialSpan=(encoded.r&0x40000000u)!=0u;
  curveWord=encoded.g;
  int first=packedSpan>>10,fiber=first/${N};
  int q=(first%${N})*${fractions}+((packedSpan>>6)&15)+(gl_VertexID/2)*(packedSpan&63);
  int j=min(q/${fractions},${N-2});
  float t=float(q-j*${fractions})/float(${fractions});
  station=float(j)+t;
  ivec2 id=ivec2(fiber%${rowSize},fiber/${rowSize});
  vec4 info=texelFetch(fiberInfo,id,0);
  ivec2 at=ivec2(id.x*${N}+j,id.y);
  vec4 a=texelFetch(fiberPath,at,0),b=texelFetch(fiberPath,at+ivec2(1,0),0);
  vec3 prev=texelFetch(fiberPath,at-ivec2(min(1,j),0),0).xyz;
  vec3 next=texelFetch(fiberPath,at+ivec2(min(2,${N-1}-j),0),0).xyz;
  vec3 l=normalize(b.xyz-prev+vec3(1.e-9)),r=normalize(next-a.xyz+vec3(1.e-9));
  vec3 d=b.xyz-a.xyz;
  float lengthAB=b.w-a.w;
  vec3 m=l*lengthAB-d,n=d-r*lengthAB;
  vec3 offset=mix(m,n,t);
  p=mix(a.xyz,b.xyz,t)+t*(1.-t)*offset;
  axis=d+(1.-2.*t)*offset+t*(1.-t)*(n-m);
  arc=mix(a.w,b.w,t);
  #ifdef FIBER_SHAPE
  vec2 shapeA=texelFetch(fiberShape,at,0).xy,shapeB=texelFetch(fiberShape,at+ivec2(1,0),0).xy;
  vec2 shape=mix(shapeA,shapeB,t);
  guideStep=shapeB.x-shapeA.x;
  #else
  vec2 shape=vec2(station,1.);
  guideStep=1.;
  #endif
  // Stagger the last full-width point by lock, then by individual hair.
  // Use distance along the rest curve so trimming or uneven sampling
  // cannot give all the tips a matching horizontal fade.
  float total=max(.00001,abs(info.w)),remaining=total-arc;
  fiberLength=total;
  float group=fract(info.x*.381966+.43);
  float seed=fract(info.y*57.31);
  float soft=.12+.325*sqrt(group)+.07*(seed-.5);
  float full=.055+.34*group*group+.068*(seed-.5);
  float taper=total*mix(soft,full,tipFullness);
  float radius=info.w<0.?(useTaper?1.52:.15):1.;
  radius*=mix(.74,1.26,fract(17.59*info.y));
  radius*=.05+.95*smoothstep(0.,taper,remaining);
  fade=smoothstep(0.,min(.021,.082*total),remaining);
  // Keep short hairs intact and soften the line where many follicles
  // emerge at the same height. This affects coverage only, never pigment.
  if(rootFade>0.){
    float entry=min(.22*total,rootFade*(.83+.34*fract(info.y*13.17)));
    fade*=mix(.03,1.,smoothstep(0.,entry,arc));
  }
  strand=vec4(info.x,shape.x,(gl_VertexID%2==0?-1.:1.)*shape.y*radius,info.y);
  accentWeight=info.z;
  if(offsetMode==1||offsetMode==2){
    int base=fiber*${N}+j;
    vec3 offA=correction(base),offB=correction(base+1);
    p+=mix(offA,offB,t);
    axis+=offB-offA;
  }
}

float density(vec3 q){
  return textureLod(extinction,q,0.).r*2.;
}
float transmittance(vec3 q,vec3 d){
  float depth=.56*density(q+.32*d)+density(q+1.12*d)
    +1.38*density(q+2.35*d)+1.84*density(q+3.9*d)+2.25*density(q+6.*d);
  return exp(-1.9*depth*shadowDepth);
}
// The key and hemisphere use the same scene lights as the character.
// Library portraits have only one directional light. A studio shot also
// has fill and two rim lights, in view space, with exposure already applied.
#if NUM_DIR_LIGHTS > 0
struct DirectionalLight { vec3 direction; vec3 color; };
uniform DirectionalLight directionalLights[NUM_DIR_LIGHTS];
#endif
#if NUM_HEMI_LIGHTS > 0
struct HemisphereLight { vec3 direction; vec3 skyColor; vec3 groundColor; };
uniform HemisphereLight hemisphereLights[NUM_HEMI_LIGHTS];
#endif
uniform vec3 ambientLightColor;

// The fill and rim lobes are wider and use the baked visibility. Only the
// key integrates a fresh beam through the volume when the light rotates.
vec3 secondary(vec3 light,vec3 T,vec3 n,vec3 v,vec3 color,float gloss,float access){
  float ll=dot(T,light),lv=dot(T,v);
  float cl=sqrt(max(0.,1.-ll*ll)),cv=sqrt(max(0.,1.-lv*lv));
  float phi=clamp((dot(light,v)-ll*lv)/max(.06,cl*cv),-1.,1.);
  float h=(ll+lv)*inversesqrt(max(.08,2.*(1.+ll*lv+cl*cv)));
  float change=.5-.5*phi;
  vec2 f=vec2(h)+vec2(.075,-.06);
  vec2 peak=exp2(-vec2(18.,34.)*f*f);
  float wrap=clamp(.46+.56*dot(n,light),0.,1.);
  vec3 body=color*(.12+.88*wrap);
  vec3 r=vec3(.18*peak.x*(1.-.44*change));
  vec3 tr=sqrt(color)*peak.y*(change*change);
  return access*cl*(body+gloss*r+tr*.75);
}
vec3 shadeFiber(vec3 rest,vec3 T,vec3 n,vec3 l,vec3 v,float t,float arc){
  vec3 cell=1./vec3(textureSize(extinction,0));
  vec3 uv=((rest-gridOrigin)*gridScale+.5)*cell;
  vec3 mainPower=vec3(0.);
  #if NUM_DIR_LIGHTS > 0
  l=directionalLights[0].direction;
  mainPower=directionalLights[0].color/2.38;
  #endif
  vec3 domePower=ambientLightColor;
  #if NUM_HEMI_LIGHTS > 0
  domePower+=hemisphereLights[0].skyColor/1.31;
  #endif
  vec3 key=normalize(transpose(mat3(modelViewMatrix))*l);
  float reach=transmittance(uv,cell*key);
  vec4 env=textureLod(extinction,uv,0.);
  float sky=exp(-1.9*shadowDepth*env.g/max(.002,1.-env.g));
  vec3 grad=vec3(env.b-128./255.,0.,env.a-128./255.);
  vec3 bent=normalize(n+mat3(modelViewMatrix)*grad*2.2+vec3(1.e-7));
  n=normalize(mix(n,bent,.56));
  float seed=clamp((strand.w-.72)/.56,0.,1.);
  float lengthAtRoot=texelFetch(rootLengths,ivec2(int(strand.x),0),0).r;
  float grow=hairGrowth(vec2(lengthAtRoot,rootFeather),arc,strand.x,seed);
  vec3 color=hairPigment(tint,accent,accentWeight,rootDye,grow);
  // Project light and eye into the fiber cross-section. Separate
  // reflection, transmission and internal reflection along the tangent.
  float tl=clamp(dot(T,l),-1.,1.),tv=clamp(dot(T,v),-1.,1.);
  float cl=sqrt(max(0.,1.-tl*tl)),cv=sqrt(max(0.,1.-tv*tv));
  float phi=clamp((dot(l,v)-tl*tv)/max(.065,cl*cv),-1.,1.);
  float front=.5+.5*phi,transmit=(1.-front)*(1.-front);
  float h=(tl+tv)*inversesqrt(max(.08,2.*(1.+tl*tv+cl*cv)));
  float spread=.102+.060*(1.-finish.y)+.027*seed;
  vec3 theta=(vec3(h)+vec3(.078,-.039,-.117)+.035*(seed-.5))/(spread*vec3(1.,.73,1.85));
  vec3 lobes=exp2(-.72135*theta*theta);
  float wrap=clamp(.49+.61*dot(n,l),.02,1.);
  float outer=clamp(dot(n,v),0.,1.);
  float root=1.-finish.z*.48*(1.-smoothstep(0.,.034,arc));
  vec3 pigment=color*root*strand.w*(1.+.16*finish.w*smoothstep(.42,1.,t));
  vec3 pale=sqrt(pigment);
  vec3 other=vec3(0.);
  #if NUM_DIR_LIGHTS > 1
  other+=.116*directionalLights[1].color*secondary(directionalLights[1].direction,T,n,v,pigment,finish.y,sky*sky);
  #endif
  #if NUM_DIR_LIGHTS > 2
  float rim=.034+.118*pow(1.-outer,1.4);
  other+=rim*.292*directionalLights[2].color*secondary(directionalLights[2].direction,T,n,v,pigment,finish.y,sky*sky);
  #endif
  #if NUM_DIR_LIGHTS > 3
  other+=rim*.318*directionalLights[3].color*secondary(directionalLights[3].direction,T,n,v,pigment,finish.y,sky*sky);
  #endif
  // Approximate multiply scattered light where adjacent fibers screen
  // some of the key. Let pale dye return more of the scattered energy.
  float broad=sqrt(reach)-reach;
  float soft=clamp(.49+.52*dot(n,l),0.,1.);
  vec3 environment=pigment*(.036+.176*sky*sky);
  vec3 body=pigment*(.98*wrap*cl*reach);
  vec3 bounce=pigment*pale*broad*(.26+.61*soft);
  vec3 reflectance=vec3(.235*lobes.x)*(.28+.72*front);
  vec3 through=pale*transmit*lobes.y*1.16;
  vec3 internal=pigment*(.26+.74*front)*lobes.z*.51;
  vec3 gloss=cl*reach*(through+finish.y*(internal+reflectance));
  float source=dot(T,normalize(v+vec3(.3,.53,.31)));
  vec3 fill=vec3(.13,.134,.143)*finish.y*sky*exp2(-15.*source*source)*(.21+.79*outer);
  vec3 rgb=mainPower*(body+bounce+gloss)+domePower*(environment+fill)+other;
  // Optional dye response. Under the same lighting, dark sections absorb
  // more color and highlights approach neutral. Grade before exposure so
  // changing camera brightness alone cannot shift the dye. Limit the gain
  // by the least channel to keep saturated dyes in gamut at constant luma.
  if(chromaResponse.x<=0.)return rgb;
  float y=dot(rgb,vec3(.2126,.7152,.0722)),value=y*chromaResponse.y;
  float gain=1.+chromaResponse.x*(1.1*(1.-smoothstep(.015,.215,value))-.68*smoothstep(.245,.65,value));
  float minimum=min(rgb.r,min(rgb.g,rgb.b));
  gain=min(gain,y/max(.000001,y-minimum));
  return max(vec3(0.),vec3(y)+(rgb-vec3(y))*gain);
}
#endif
`

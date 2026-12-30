// Face UDIM 1001, top row v=1. Opaque linear data PNG. Red and green
// hold natural-log corrections to R/G and B/G. Blue is confidence.
// Keep these data separate from the base color, normal and photo layers.
export const faceChromaSlot='mapFaceChroma'
export const faceChromaLimit=.35
export const faceChromaControl={
  id:'mapFaceChromaStrength',label:'Face chroma strength',min:0,max:100,unit:'%',step:1,default:100
}

export function validateFaceChroma(image){
  const {width,height,chart}=image
  if(!Number.isInteger(width)||width!==height||width<32||width>2048)
    throw Error('Use a square face chroma PNG from 32 to 2048 pixels.')
  if(chart!==undefined&&chart!=='petite-v1')throw Error('Unsupported face chroma UV chart.')
}

export function validateFaceChromaPNG(bytes){
  const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes)
  const signature=[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]
  if(signature.some((x,i)=>data[i]!==x)||data[24]!==8||![2,6].includes(data[25]))
    throw Error('Use an 8-bit RGB or RGBA PNG for face chroma.')
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength)
  validateFaceChroma({width:view.getUint32(16),height:view.getUint32(20)})
}

// Premultiply signed corrections by confidence before any bilinear or mip
// filtering. Store each product as a whole byte and a signed remainder to
// avoid losing faint corrections to rounding. 128 in all four slots is zero.
export function packFaceChroma(data){
  let present=false
  for(let i=0;i<data.length;i+=4){
    if(data[i+3]!==255)throw Error('Face chroma must be opaque. Put confidence in the blue channel.')
    const weight=data[i+2]
    for(let c=i;c<i+2;c++){
      const product=Math.max(-127,data[c]-128)*weight
      if(product)present=true
      const whole=Math.round(product/255)
      data[c]=128+whole
      data[c+2]=128+product-whole*255
    }
  }
  return present?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):null
}

export function faceChromaPass(material,amount){
  if((amount>0)===!!material.defines.FACE_CHROMA_MAP)return
  if(amount>0)material.defines.FACE_CHROMA_MAP=1
  else delete material.defines.FACE_CHROMA_MAP
  material.needsUpdate=true
}

export const faceChromaGLSL=`
#if defined(FACE_CHROMA_MAP) || defined(FACE_CHROMA_PROBE)
#ifdef FACE_CHROMA_MAP
uniform vec2 customFaceChroma;
#endif
#ifdef FACE_CHROMA_PROBE
uniform vec2 faceChromaProbe;
#endif
vec3 correctedFaceChroma(vec3 pigment){
  vec2 st=vec2(vTileUV.x*2.,1.-vTileUV.y);
#ifdef FACE_CHROMA_MAP
  vec2 dx=dFdx(st),dy=dFdy(st);
#endif
  if(st.x>=1.)return pigment;
  vec2 delta=vec2(0.);
#ifdef FACE_CHROMA_MAP
  vec4 code=textureGrad(customLayers,vec3(st,customFaceChroma.x),dx,dy)*255.-128.;
  delta=(code.rg+code.ba/255.)*(customFaceChroma.y*${faceChromaLimit}/127.);
#endif
#ifdef FACE_CHROMA_PROBE
  delta+=faceChromaProbe;
#endif
  if(dot(delta,delta)<1.e-16)return pigment;
  const vec3 weights=vec3(.2126,.7152,.0722);
  vec3 result=pigment*exp(vec3(delta.x,0.,delta.y));
  float y=dot(result,weights);
  return y>0.?result*(dot(pigment,weights)/y):pigment;
}
#endif
`

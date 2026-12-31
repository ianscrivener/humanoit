import {DataTexture,DataUtils,RGBAFormat,HalfFloatType,FloatType,LinearFilter,EquirectangularReflectionMapping} from 'three'
import {lightingResolution} from './background-settings.js'

// Average radiance, never display RGB or a point sample. Latitude cells
// carry different solid angles; integrate their weights and fractional
// pixel coverage so a small sun is not dropped between samples.
const halfValues=new Float32Array(65536)
for(let i=0;i<halfValues.length;i++)halfValues[i]=DataUtils.fromHalfFloat(i)
const finite=value=>Number.isFinite(value)?Math.max(0,value):0
const half=value=>DataUtils.toHalfFloat(Math.min(65504,Math.max(0,value)))
export function environmentTexture(source,requested){
  const {width:sw,height:sh,data}=source.image
  const width=Math.min(sw,lightingResolution(requested))
  if(width===sw)return source
  if(!data||data.length!==sw*sh*4||source.format!==RGBAFormat||
    ![HalfFloatType,FloatType].includes(source.type)||sw!==sh*2)
    throw Error('The panorama has an unsupported HDR texture format.')
  const height=width/2,ratio=sw/width,output=new Uint16Array(width*height*4)
  const values=source.type===HalfFloatType?halfValues:null
  // Precompute vertical solid-angle weights for complete source rows.
  const angles=new Float64Array(sh+1)
  for(let y=0;y<=sh;y++)angles[y]=Math.cos(Math.PI*y/sh)
  const yCos=y=>Number.isInteger(y)?angles[y]:Math.cos(Math.PI*y/sh)
  const alpha=half(1)
  for(let y=0;y<height;y++){
    const top=y*ratio,bottom=(y+1)*ratio,ys=Math.floor(top),ye=Math.min(sh,Math.ceil(bottom))
    const vertical=new Float64Array(ye-ys)
    for(let iy=ys;iy<ye;iy++)vertical[iy-ys]=yCos(Math.max(top,iy))-yCos(Math.min(bottom,iy+1))
    const scale=1/((yCos(top)-yCos(bottom))*ratio)
    for(let x=0;x<width;x++){
      const left=x*ratio,right=(x+1)*ratio,xs=Math.floor(left),xe=Math.min(sw,Math.ceil(right))
      let r=0,g=0,b=0
      for(let iy=ys;iy<ye;iy++){
        const weight=vertical[iy-ys]
        let p=(iy*sw+xs)*4
        for(let ix=xs;ix<xe;ix++,p+=4){
          const w=weight*(Math.min(right,ix+1)-Math.max(left,ix))
          if(values){
            r+=w*finite(values[data[p]]);g+=w*finite(values[data[p+1]]);b+=w*finite(values[data[p+2]])
          }else{
            r+=w*finite(data[p]);g+=w*finite(data[p+1]);b+=w*finite(data[p+2])
          }
        }
      }
      const i=(y*width+x)*4
      output[i]=half(r*scale);output[i+1]=half(g*scale);output[i+2]=half(b*scale);output[i+3]=alpha
    }
  }
  const texture=new DataTexture(output,width,height,RGBAFormat,HalfFloatType)
  texture.mapping=EquirectangularReflectionMapping
  texture.colorSpace=source.colorSpace
  texture.flipY=source.flipY
  texture.minFilter=texture.magFilter=LinearFilter
  texture.needsUpdate=true
  return texture
}

import {strToU8,zipSync} from 'fflate'
import {linearPng} from '../platform/linear-png.js'
import {makeLipSurface} from '../portrait/lip-relief.js'
import {accents} from '../portrait/accents.js'
import {appearanceControls} from '../portrait/complexion.js'
import {lipMapWidth as width,lipMapHeight as height,unpackLipMap} from './map.js'

// Differentiate the two strips independently. PNG row indices run down
// while tangent +Y runs up. Height amplitude is artistic, in chart texels.
const amplitude=1
function normals(h){
  const rgb=new Uint8Array(3*h.length)
  for(let i=0;i<h.length;i++){
    const x=i%width,y=Math.floor(i/width)%(height/2)
    const l=x?1:0,r=x<width-1?1:0,t=y?1:0,b=y<height/2-1?1:0
    const nx=amplitude*(h[i-l]-h[i+r])/((l+r)*255)
    const ny=amplitude*(h[i+b*width]-h[i-t*width])/((t+b)*255)
    const scale=127.5/Math.hypot(nx,ny,1)
    rgb[3*i]=Math.round(127.5+scale*nx)
    rgb[3*i+1]=Math.round(127.5+scale*ny)
    rgb[3*i+2]=Math.round(127.5+scale)
  }
  return rgb
}

export async function exportLipMaps(look){
  const {bytes,source}=look?.faceFidelity===true&&look.lipMap==null?
    {bytes:makeLipSurface(),source:'procedural'}:unpackLipMap(look?.lipMap)
  const files={},controls={}
  for(const c of [...appearanceControls,...accents]){
    if(c.group!=='Lips')continue
    const value=look[c.id]??c.default??0
    if(c.type==='color'?typeof value!=='string'||!/^#[0-9a-f]{6}$/i.test(value):!Number.isFinite(value))
      throw Error('Invalid lip appearance setting')
    controls[c.id]=value
  }
  for(const [channel,name] of ['height','pigment-variation','roughness','wetness'].entries()){
    const plane=new Uint8Array(width*height)
    for(let i=0;i<plane.length;i++)plane[i]=bytes[4*i+channel]
    files[name+'.png']=linearPng(plane,width,height)
    if(channel===0)files['normal.png']=linearPng(normals(plane),width,height,3)
  }
  const metadata={
    format:'Humanoit lip detail',version:1,source,width,height,
    uv:{origin:'top left',u:'Character right to character left',
      v:'Upper rim to upper contact in rows 0–127, lower contact to lower rim in rows 128–255'},
    interpretation:'Linear data, raw chart before material controls. Colors are sRGB tint settings. All detail is estimated in artistic units.',
    maps:{
      'height.png':'128 neutral, higher values raised',
      'normal.png':{space:'OpenGL tangent +Y up',derivedFrom:'height.png',fullRangeTexels:amplitude},
      'pigment-variation.png':'128 neutral, higher values deepen pigment',
      'roughness.png':'128 neutral, higher values increase roughness',
      'wetness.png':'0 dry, 255 wet'
    },
    controls
  }
  files['material.json']=strToU8(JSON.stringify(metadata,null,2))
  return new Blob([zipSync(files,{level:0,mtime:new Date(1980,0,1)})],{type:'application/zip'})
}

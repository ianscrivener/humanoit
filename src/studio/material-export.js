import {epicExportNotice} from '../epic/export-terms.js'
import {usesCharacterPackage} from '../character/export-source.js'
import {zipSync,strToU8} from 'fflate'
import {catalog,materialSlot} from './material-slots.js'
import {exportGeometry,bakeOutfit} from './bake.js'
import {groomMaps} from './fiber-maps.js'
import {faceCapabilities,textureSupport} from './face-capabilities.js'

const maps=[
  ['BaseColor',0,null,'sRGB'],['Normal',2,null,'linear'],['Roughness',1,1,'linear'],
  ['Cavity',3,1,'linear'],['Occlusion',3,0,'linear'],['GarmentMask',3,2,'linear']
]
// gl.readPixels starts at the lower left. PNGs start at the upper left.
// Keep padding and use neutral values outside painted/expanded chart edges.
export function tilePixels(source,w,h,name,component){
  const data=new Uint8ClampedArray(4*w*h)
  for(let row=0;row<h;row++){
    let s=(h-1-row)*w*4
    for(let k=row*w*4,end=k+w*4;k<end;k+=4,s+=4){
      if(!source[s+3]){
        if(name==='Normal'){data[k]=128;data[k+1]=128;data[k+2]=255}
        else if(name==='ExpressionSlope'){data[k]=128;data[k+1]=128}
        else if(name==='ExpressionColor')data[k]=data[k+1]=data[k+2]=128
        else if(name.startsWith('Roughness')||name.startsWith('Occlusion')||name==='Cavity'){
          data[k]=data[k+1]=data[k+2]=name.startsWith('Roughness')?128:255
        }
      }else if(component===null){
        data[k]=source[s];data[k+1]=source[s+1];data[k+2]=source[s+2]
      }else data[k]=data[k+1]=data[k+2]=source[s+component]
      data[k+3]=255
    }
  }
  return data
}
async function encode(canvas,data,w,h){
  canvas.getContext('2d',{alpha:false}).putImageData(new ImageData(data,w,h),0,0)
  const png=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed.')),'image/png'))
  return new Uint8Array(await png.arrayBuffer())
}
export async function textureBundle(stage,size,{state,faceOnly=false,progress=()=>{}}={}){
  const support=textureSupport(stage.figure.body,faceOnly)
  if(support.status!=='available')throw Error(support.reason)
  await stage.figure.surface.library.ready()
  const geometry=exportGeometry(stage.figure)
  const canvas=document.createElement('canvas')
  const files={}
  const descriptor={format:'Humanoit surface',version:1,normal:'OpenGL +Y',uv:'bottom-left',tiles:[]}
  const look=stage.look
  if(look?.faceFidelity===true)descriptor.faceFidelity=faceCapabilities(look,faceOnly?'faceMaps':'maps')
  if(look?.creatorMaterials){
    const settings=structuredClone(look.creatorMaterials)
    if(faceOnly)delete settings.items.Body
    descriptor.materialOverrides={...settings,bindings:Object.fromEntries(Object.keys(settings.items).map(k=>[k,catalog[k].slot]))}
  }
  try{
    for(const tile of faceOnly?[0]:[0,1]){
      const region=stage.figure.body.uvTiles[tile],id=1001+tile
      progress('Baking '+region.toLowerCase()+' textures…')
      await new Promise(r=>requestAnimationFrame(r))
      const {maps:images,w,h,groom,composite,motion}=bakeOutfit(stage,geometry,size,{tile})
      const item={region,id,width:w,height:h,maps:{}}
      descriptor.tiles.push(item)
      canvas.width=w;canvas.height=h
      const metal=look&&materialSlot(look,region)?.metal>0||(!tile&&stage.figure.surface.makeup?.enabled)
      const channels=maps.slice()
      if(groom)channels.push(['OcclusionGroom',3,2,'linear'])
      if(metal)channels.push(['Metallic',1,2,'linear'])
      if(motion){
        item.expression=stage.figure.surface.motion.weights
        channels.push(['ExpressionColor',4,null,'linear'],['ExpressionSlope',5,null,'linear'])
      }
      if(composite){
        channels.push(['BaseColorGroom',images.length,null,'sRGB'],['RoughnessGroom',images.length+1,1,'linear'])
        images.push(...composite)
      }
      for(const [name,index,component,colorSpace] of channels){
        if(!tile&&name==='GarmentMask')continue
        const filename=region+'/'+name+'.'+id+'.png'
        item.maps[name]={filename,colorSpace}
        progress('Encoding '+region.toLowerCase()+' · '+name)
        files[filename]=await encode(canvas,tilePixels(images[index],w,h,name,component),w,h)
      }
      if(groom){
        item.groom=groom.descriptor
        for(const {name,size,bits,usage,png} of groomMaps(groom)){
          const filename=region+'/'+name+'.'+id+'.png'
          item.maps[name]={filename,colorSpace:'linear',width:size,height:size,bits,usage}
          files[filename]=png
          progress('Encoding face · '+name)
          await new Promise(r=>requestAnimationFrame(r))
        }
      }
    }
    files['materials.json']=strToU8(JSON.stringify(descriptor,null,2))
    files['README.txt']=strToU8([
      'Humanoit surface maps','',
      'Use these with the matching neutral OBJ templates or DNA UVs.',
      'The face occupies tile 1001. The body occupies tile 1002 when included.',
      'Use sRGB for BaseColor and BaseColorGroom. Treat all other PNGs as linear data.',
      'Normals use the OpenGL positive green convention. Flip green in a DirectX material.',
      'Cavity contains local creases, occlusion contains the longer-range baked shadow.',
      'The garment mask identifies the integrated outfit. Separate wardrobe meshes are in the GLB.',
      'The display shader also uses view-dependent effects that are absent from static maps.',
      ...(descriptor.tiles[0].expression?[
        '', 'Expression detail at the exported pose',
        'BaseColor, Normal and Roughness already contain the active expression.',
        'ExpressionColor is the linear RGB change encoded as delta * 0.5 + 0.5.',
        'ExpressionSlope RG is the head-space X/Y slope encoded as slope * 0.4 + 0.5. B is the mask.',
        'Use these for inspection or authoring. Do not add them a second time.'
      ]:[]),
      ...(descriptor.tiles[0].groom?[
        '', 'Facial groom · Face UV tile 1001',
        'See materials.json for per-channel packing, group IDs, projection reach and root map size.',
        'U increases right. V increases up. The first PNG row is the top (V = 1). Clamp at atlas edges.',
        'Roots include cut follicles. Shaved contains only cut follicles. Empty skin has neither.',
        'Depth goes from +reach to zero (exterior), zero to -reach (interior), or +reach to -reach (both).',
        'The nearest shaft supplies attributes. Ties favor triangle order, then the higher segment midpoint and curve order.',
        'Static composites integrate visible pigment by area, including subpixel crossings.',
        'Direction points toward the tip in increasing U, orthogonalized increasing V and outward normal.',
        'Preserve mirrored chart handedness. Transform to a common frame before averaging directions.',
        'Coverage gates visibility. Gutter padding copies attributes only. Use nearest filtering for IDs and flags.',
        'For mipmaps filter pigment multiplied by opacity alongside opacity. Keep IDs at full resolution.',
        'GroomMaterial green includes coverage. Avoid applying coverage twice.',
        'OcclusionGroom includes skin AO and ambient blocking from exposed shafts. Use it in place of Occlusion.',
        'Use clean Occlusion when your renderer calculates hair occlusion. Keep both maps out of BaseColor.',
        'If present, BaseColorGroom and RoughnessGroom replace their plain counterparts for a static surface.',
        descriptor.tiles[0].groom.output==='hybrid'?
          'Keep the matching Hybrid GLB strands. Only the remaining shafts are projected. Root masks and ambient occlusion include both sets.':
          'Hide corresponding strands when using those variants. Retain geometry for motion and silhouettes.',
        ...descriptor.tiles[0].groom.warnings
      ]:[]),
      ...(!state||usesCharacterPackage(stage.figure.body,state,faceOnly?'faceMaps':'maps')?epicExportNotice:[])
    ].join('\n'))
    return zipSync(files,{level:0})
  }finally{canvas.width=canvas.height=1;geometry.dispose();stage.render()}
}

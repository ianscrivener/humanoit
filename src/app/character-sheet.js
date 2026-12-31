import {Color,Vector2,Vector3} from 'three'
import {reviewBounds} from '../automation/review-render.js'
import {solidBackdrop,moods,sceneRigLook} from '../studio/rig-light.js'
import {translate} from './i18n/engine.js'
import {views} from '../studio/view.js'
import {paintBackground,photo} from './photo.js'
import {captureSizes,preference} from './preferences.js'

// Azimuth in radians. Left shows the character's own left side.
export const sheetViews=[['front',0],['threeQuarter',Math.PI/4],['left',Math.PI/2],['back',Math.PI]]

// One scale and one baseline for every column, in metres. Columns are as
// wide as the character is from that side, so a profile sits closer in.
export function sheetLayout(bounds,size,angles=sheetViews){
  const {x,y,z}=bounds.getSize(new Vector3())
  if(bounds.isEmpty()||!(y>0)||![x,y,z].every(Number.isFinite))throw Error('Show the character before exporting a sheet.')
  const gap=.07*y,margin=.09*y,caption=.075*y
  const columns=angles.map(([id,azimuth])=>
    ({id,azimuth,width:Math.abs(x*Math.cos(azimuth))+Math.abs(z*Math.sin(azimuth))+gap}))
  const width=columns.reduce((sum,c)=>sum+c.width,2*margin-gap),height=y+2*margin+caption
  const scale=size/Math.max(width,height),px=v=>Math.max(1,Math.round(v*scale))
  // A little headroom keeps antialiased hair and soles inside the cell.
  const pad=.03*y,span=y+2*pad
  let left=margin-gap*.5
  for(const c of columns){
    c.x=px(left);left+=c.width
    c.width=px(left)-c.x
  }
  return {width:px(width),height:px(height),columns,cell:{y:px(margin-pad),height:px(span)},
    span,caption:{y:px(height-margin*.75),size:px(.032*y)}}
}

// Captions follow the backdrop. Without one, a mid grey reads on both
// white and dark pages.
function inkOn(look,transparent){
  if(transparent)return '#7d808a'
  const color=solidBackdrop(look)
  const dark=color?new Color(color).getHSL({}).l<.28:moods[sceneRigLook(look,false).light].deep>.5
  return dark?'#d9dce3':'#4b4e57'
}

// Draw each side with the live stage, so hair, outfit and shading match the
// viewport. Orthographic cameras keep the heights comparable. Everything
// runs in one task and the user's camera is back before the next frame.
export function drawSheet(ctx,{size=preference('captureSize'),transparent=preference('transparentPNG'),label=id=>translate(views[id])}={}){
  const {stage,view}=ctx,{renderer,orbit}=stage
  if(ctx.comparing||stage.reference)throw Error('Close Compare before exporting a character sheet.')
  const longest=captureSizes.some(([n])=>n&&n===size)?size:3840
  view.stop()
  const saved=view.save(ctx.crop,ctx.side)
  const ortho=!!stage.camera.isOrthographicCamera
  const floors=stage.floors,shown=floors.map(floor=>floor.visible)
  const restoreGroom=ctx.groomInspection?.suspend()
  const buffer=new Vector2(),ratio=renderer.getPixelRatio()
  let aspect
  try{
    stage.setCropDepth(0)
    renderer.getSize(buffer)
    aspect=stage.camera.aspect
    stage.scene.updateMatrixWorld()
    const bounds=reviewBounds(stage.figure,'clothing'),center=bounds.getCenter(new Vector3())
    const sheet=sheetLayout(bounds,longest)
    const out=document.createElement('canvas')
    out.width=sheet.width;out.height=sheet.height
    const g=out.getContext('2d')
    if(!transparent)paintBackground(ctx,g,out)
    // The floor is edge-on here and would only add a line under the soles.
    for(const floor of floors)floor.visible=false
    stage.setProjection(true)
    const {camera}=stage,distance=sheet.span/(2*Math.tan(camera.fov*Math.PI/360))
    camera.up.set(0,1,0)
    for(const {id,azimuth,x,width} of sheet.columns){
      renderer.setDrawingBufferSize(width,sheet.cell.height,1)
      camera.aspect=width/sheet.cell.height
      orbit.target.copy(center)
      camera.position.set(Math.sin(azimuth),0,Math.cos(azimuth)).multiplyScalar(distance).add(center)
      orbit.update()
      g.drawImage(photo(ctx,Infinity,false,true),x,sheet.cell.y,width,sheet.cell.height)
      g.fillStyle=inkOn(ctx.s.look,transparent)
      g.font='500 '+sheet.caption.size+'px system-ui,sans-serif'
      g.textAlign='center'
      g.fillText(label(id),x+width/2,sheet.caption.y)
    }
    return out
  }finally{
    floors.forEach((floor,i)=>floor.visible=shown[i])
    if(aspect){
      renderer.setDrawingBufferSize(buffer.x,buffer.y,ratio)
      stage.camera.aspect=aspect
    }
    stage.setProjection(ortho)
    stage.camera.updateProjectionMatrix()
    restoreGroom?.()
    view.restore(saved)
  }
}

export function characterSheet(ctx,options){
  return new Promise((resolve,reject)=>drawSheet(ctx,options)
    .toBlob(blob=>blob?resolve(blob):reject(Error('PNG encoding failed')),'image/png'))
}

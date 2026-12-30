import {Box3,Vector3} from 'three'
import {clamp} from './ui.js'

// Center a crop in the calibrated photo's coordinates. At 1 px/m and a
// 2-by-2 viewport, projected X and Y are the offsets from the photo origin
// in metres. Pan and zoom can then be shared with the image underneath.
export function referenceCrop(ctx,p,{id,side},anchor,midHeight,w,h,base){
  const camera=p.viewCamera(p.angle,p.item()?.camera,2,2,1,1,1)
  if(anchor){
    camera.position.add(anchor)
    camera.updateMatrixWorld()
  }
  const {body,stage}=ctx,m=stage.model
  const v=new Vector3(),area=new Box3()
  function include(buffer,i,y=0,z=0){
    v.fromArray(buffer,i*3).add(stage.figure.group.position)
    v.y+=y;v.z+=z
    area.expandByPoint(v.project(camera))
  }
  const joint=(name,y,z)=>include(m.joints,body.jointNames.indexOf(name),y,z)
  let width,height,padding=0
  // Without a face to point at, the whole head stands in for its eyes and mouth.
  if(id==='head'||!body.head&&(id==='eyes'||id==='mouth')){
    joint(body.engine==='epic'?'head':'c_head',.052,.024)
    width=.30;height=.37
  }else if(id==='eyes'||id==='mouth'){
    const mouth=id==='mouth',both=side==='both'
    const ids=mouth?[2909,2879]:both?[4009,3896,938,825]:side==='left'?[4009,3896]:[938,825]
    for(const i of ids)include(m.positions,i,0,mouth?.003:.005)
    width=mouth?.116:both?.135:.062
    height=mouth?.077:both?.079:.048
    padding=.024
  }else{
    const feet=id==='feet'
    const names=feet?/^(foot|ball|bigtoe|indextoe|middletoe|ringtoe|littletoe)_/:/^(hand|thumb|index|middle|ring|pinky)_/
    const both=id==='handPair'||feet&&side==='both'
    const suffix=side==='right'?'_r':'_l'
    for(const [i,name] of body.jointNames.entries()){
      if(names.test(name)&&(both||name.endsWith(suffix)))include(m.joints,i,feet?.015:0)
    }
    width=height=feet?.30:.25
    padding=feet?.16:.11
  }
  const center=area.getCenter(new Vector3()),size=area.getSize(v)
  // Compensate for the lens and for depth at the selected feature.
  const depth=camera.isPerspectiveCamera?-center.clone().applyMatrix4(camera.projectionMatrixInverse).z:1
  const scale=camera.projectionMatrix.elements[5]/depth
  const unit=Math.min(w/Math.max(width*scale,size.x+padding*scale),h/Math.max(height*scale,size.y+padding*scale))
  return {x:-center.x,y:center.y-midHeight,zoom:clamp(unit/base,.25,80)}
}

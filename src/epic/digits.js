import {fingers,toes} from '../extremities/controls.js'

// Measurements in the last phalanx frame of the canonical welded body.
// Each row gives the axial start/end, transverse center/radius, and the
// height of the dorsal crest at the cuticle and free margin, in millimetres.
// The nail plate is continuous with the digit on this topology.
export const beds={
  thumb_03:[13.7,29.2,.95,6.6,4.4,3.4],
  index_03:[10.2,23.8,-.32,5.4,4.9,3.2],
  middle_03:[9.8,23.3,-.34,5.5,6.3,5.1],
  ring_03:[9.2,21.5,.32,5.1,6.3,5.9],
  pinky_03:[11.4,22.6,-.94,4.5,5.7,4.0],
  bigtoe_02:[12.7,28.8,-3.12,9.2,3.3,4.4],
  indextoe_02:[18.7,30.0,-.78,5.85,3.2,2.9],
  middletoe_02:[16.8,27.3,-1.04,5.25,4.1,3.6],
  ringtoe_02:[14.3,23.1,.51,4.51,1.9,.05],
  littletoe_02:[11.4,18.8,.42,3.85,2.5,.41]
}

function bindBeds(ids,level){
  return ['left','right'].flatMap(side=>ids.map(id=>{
    const name=id+level
    return {side,id,jointName:name+(side==='left'?'_l':'_r'),bed:beds[name]}
  }))
}

export const nailBeds={
  fingers:bindBeds(fingers,'_03'),
  toes:bindBeds(toes,'_02')
}

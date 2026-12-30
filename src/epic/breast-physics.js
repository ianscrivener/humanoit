import {Vector3} from 'three'
import {clamp} from '../math/mesh.js'
import {makeCage,settleCages,cageMotion} from './soft-body.js'

function cage(surface,patch,settings,base,bindings){
  const {center,sign,side,points}=patch
  const controls=settings[side]||{},cfg=settings.physics
  const apex=new Vector3().fromArray(surface,center)
  const foot=points.reduce((best,p)=>p.foldDistance<best.foldDistance?p:best)
  const depthAt=p=>.89*(p[center+2]-p[foot.i+2])+.45*sign*(p[center]-p[foot.i])
  const growth=depthAt(surface)-depthAt(base)
  const depth=clamp(.027+depthAt(surface),.031,.111)
  const span=clamp(Math.abs(base[center]),.064,.115)
  const width=clamp(.018+.54*span+.00032*(controls.size||0)+.00042*(controls.width||0),.042,.098)
  const height=clamp(.038+.37*span+.00029*(controls.size||0),.048,.1)
  const normal=new Vector3(.39*sign,0,.921).normalize()
  const tangent=new Vector3(normal.z*sign,0,-.39).normalize()
  // Existing bodies were modelled upright. Remove an estimated fraction
  // of their original load, leaving the newly added volume unsupported.
  const preload=clamp(.54-.35*growth/.025,.12,.72)
  const result=makeCage({apex,normal,tangent,width,height,depth,points,sign,preload,
    mu:550*Math.pow(6,(cfg.firmness-50)/50),damping:4+.32*cfg.damping,
    support:cfg.support*.01,gravity:9.81*(1+.008*(controls.gravity||0))},bindings)
  // Gesture bindings are shared across slider samples. Keep their
  // original weights, attenuating this cage's skin response only.
  if(controls.flatten){
    const gain=1-controls.flatten*.01
    result.bindings=result.bindings.map(pt=>({...pt,edge:pt.edge*gain}))
  }
  return result
}

export function settleBreasts(p,patches,settings,base,bindings){
  return settleCages(p,patches.map(patch=>cage(p,patch,settings,base,bindings)))
}

export function breastMotion(body,rest){
  return cageMotion(body,rest,rest.breastCages,'spine_04')
}

import {normals} from '../math/mesh.js'
import {standardLens} from '../studio/optics.js'
import {createBind} from './bind.js'
import {createRegions} from './regions.js'
import {makeFitter} from './solve.js'

const f=Math.fround

function cameraSettings(){
  const defaults=Float32Array.from(standardLens.defaults)
  const half=defaults[3]/2,radians=f(Math.PI/180),degrees=f(180/f(Math.PI))
  const field=mm=>mm>1e-8?f(2*degrees*f(Math.atan(f(half/f(mm))))):0
  function focal(fov){
    const angle=f(Math.max(0,Math.min(179,f(fov)))*radians/2)
    return f(half/Math.max(1e-8,f(Math.tan(angle))))
  }
  return {defaults,field,focal}
}

// The pad interpolates the two adjacent donors by angle. Marker size
// changes only the central dead zone, which is one pixel at radius 150.
function blendWeights(x,y,size=1){
  if(![x,y,size].every(Number.isFinite)||!(size>0))throw new RangeError('Invalid manipulator position')
  const weights=[0,0,0],radius=Math.hypot(x,y)
  if(radius*size<=1/150)return weights
  const sector=Math.atan2(-x,-y)*1.5/Math.PI+3
  const i=Math.floor(sector),t=sector-i,strength=Math.min(radius,1)
  weights[i%3]=f(strength*(1-t))
  weights[(i+1)%3]=f(strength*t)
  return weights
}

const validControl=x=>Number.isFinite(x)&&Math.abs(x)<500
function archiveControls(b,fitter){
  const {globalCount:m,globalBasis:basis}=b,n=b.rawNames.length
  function check(values,count){
    if(values.length!==count||!values.every(validControl))
      throw Error('Incompatible body state control layout.')
  }
  // The saved local channels include independent left and right residuals.
  // Only the shared global projection is needed from the measurement fit.
  function archiveGui(values){
    check(values,n)
    fitter??=makeFitter(b,[])
    const gui=new Float32Array(n+m)
    gui.set(values)
    gui.set(fitter.globalFor(gui.subarray(0,n)),n)
    for(let i=0;i<n;i++){
      let global=0
      for(let k=0;k<m;k++)global=f(global+f(basis[i*m+k]*gui[n+k]))
      gui[i]-=global
    }
    return gui
  }
  function archiveRaw(values){
    check(values,n+m)
    const gui=values instanceof Float32Array?values:Float32Array.from(values)
    const raw=gui.slice(0,n)
    for(let i=0;i<n;i++){
      for(let k=0;k<m;k++)raw[i]+=f(basis[i*m+k]*gui[n+k])
    }
    return raw
  }
  return {archiveGui,archiveRaw}
}

export function bodyExtras(b,fitter){
  function archiveNormals(lod,points,triangles){
    if(![0,1,2,3].includes(lod)||points.length!==[b.vertexCount,13575,4597,1239][lod]*3||
       (triangles?.length||0)!==[0,81438,27570,7422][lod])throw Error('Incompatible body normals layout.')
    // Binary state files use fixed polygon slots from the import chart.
    return normals(points,lod?triangles:(b.chartSource?.triangles??b.triangles))
  }
  return {camera:cameraSettings(),...archiveControls(b,fitter),archiveNormals,blendWeights,
    blendRegions:createRegions(b),updateBind:createBind(b)}
}

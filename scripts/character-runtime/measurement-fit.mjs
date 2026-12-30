// Fit physical tape and report samples on the installed character's bind.
// Import pins and the heel used to set the editing floor remain discrete.
import {measurementContours,measurementKeypoints} from '../../src/character/measurement-plan.js'
import {fittedStations} from '../../src/character/scan-geometry.js'

// Give rounded centimetre and score targets one Float32 step of headroom
// at either end, including the nested height-dependent bounds.
function outward(value,dir){
  if(!Number.isFinite(value))throw Error('Invalid slider endpoint')
  const f=Float32Array.of(value),bits=new Uint32Array(f.buffer)
  if(!f[0])f[0]=dir*2**-149
  else bits[0]+=Math.sign(f[0])*dir
  if(!Number.isFinite(f[0])||!((f[0]-value)*dir>0))throw Error('Invalid slider expansion')
  return f[0]
}

export function installMeasurementFit({assets,body}){
  const spec=JSON.parse(assets.get('model.json')),shape=spec.body
  const {contours}=shape,points=spec.scan?.customKeypoints??[]
  if(shape.measurementFit!==undefined||shape.landmarkFit!==undefined||!contours?.length)
    throw Error('Expected an uncalibrated measurement profile')
  const ids=new Set(points.map(p=>p.index))
  for(const c of contours)for(const id of c.vertex??[])ids.add(id)
  const station=fittedStations(body,ids)
  let tapes=0,samples=0,contacts=0
  for(const c of contours){
    if(c.type!=='Semantic'){
      c.stations=c.vertex.map((id,i)=>{
        const fixed=c.type==='Axis'&&i===0
        samples++
        if(fixed)contacts++
        return station(id,fixed)
      })
      delete c.vertex
      tapes++
    }
    if(!(c.minInputValue<c.maxInputValue))throw Error('Invalid slider interval')
    for(const [side,dir] of [['min',-1],['max',1]]){
      const key=side+'InputValue',pair=c[side+'VariableInputRange']
      c[key]=outward(c[key],dir)
      if(pair)for(const k of ['lower','upper'])pair[k]=outward(pair[k],dir)
    }
  }
  shape.measurementFit=1
  if(points.length)shape.landmarkFit=points.map(({index})=>station(index))
  measurementContours(shape,body)
  measurementKeypoints(spec.scan,shape,body)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {tapes,samples,contacts,landmarks:points.length,ranges:contours.length}
}

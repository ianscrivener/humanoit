import {MathUtils,SpotLight} from 'three'
import {clearKeyFlag,keyFlagControls,updateKeyFlag} from './key-flag.js'

// A finite lamp has a changing direction across the subject. Its brightness
// slider measures incident light at the aim point, independent of distance.
const number=(x,lo,hi,base)=>Number.isFinite(x)?MathUtils.clamp(x,lo,hi):base
const color=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)
const aim=value=>Array.isArray(value)&&value.length===3&&[0,1,2].every(i=>Number.isFinite(value[i]))
export const keyDiameterLimit=80
const limits={keyDiameter:[0,keyDiameterLimit],rimPower:[0,200],rimAngle:[-180,180],rimElevation:[-80,80],
  ...Object.fromEntries(keyFlagControls.map(({id,min,max})=>[id,[min,max]]))}

export function lightSetting(look,id,fallback){
  const [lo,hi]=limits[id]
  return number(look[id],lo,hi,fallback)
}

// Imported settings also reach the color picker and the aim controls,
// which need the same fallback as the renderer for malformed values.
export function normalizeCloseLights(look){
  for(const id of ['keyColor','keyFlagColor','fillColor','rimColor','ambientColor','backdrop'])if(!color(look[id]))delete look[id]
  for(const id of ['keyTarget','fillTarget'])if(!aim(look[id]))delete look[id]
  if(look.keyFlag!==true)delete look.keyFlag
  if(look.rimIndependent!==true)delete look.rimIndependent
  if(look.polishStrip!==true)delete look.polishStrip
  for(const id of Object.keys(limits)){
    if(Number.isFinite(look[id]))look[id]=lightSetting(look,id)
    else delete look[id]
  }
}

export function tintLamp(light,value){
  if(color(value))light.color.set(value)
}
export function tintAmbient(hemi,settings){
  if(!color(settings.ambientColor))return
  hemi.color.set(settings.ambientColor)
  hemi.groundColor.copy(hemi.color)
}

export function tintKey(light,settings){
  const c=light.color
  if(color(settings.keyColor))c.set(settings.keyColor)
  if(!Number.isFinite(settings.keyWarmth)||!settings.keyWarmth)return
  // Shift the illuminant in linear light without tinting the fill or rim.
  const t=number(settings.keyWarmth*.01,-1,1,0)
  const red=c.r*(2**(.65*t)-1),blue=c.b*(2**(-.91*t)-1)
  const change=(.2126*red+.0722*blue)/.7152
  const scale=change>c.g?c.g/change:1
  c.r+=red*scale;c.b+=blue*scale;c.g=Math.max(0,c.g-change*scale)
}

export function closeLight(scene,source,role='key'){
  let spot
  function update(settings){
    source.visible=settings[role+'Spot']!==true
    if(source.visible){
      if(spot){
        spot.visible=false
        spot.intensity=0
        clearKeyFlag(spot)
      }
      return
    }
    if(!spot){
      spot=new SpotLight()
      spot.name='Studio close-up '+role
      spot.castShadow=source.castShadow
      spot.shadow.mapSize.set(1024,1024)
      spot.shadow.normalBias=.00085
      scene.add(spot,spot.target)
    }
    const target=settings[role+'Target']
    if(aim(target))spot.target.position.fromArray(target)
    else spot.target.position.copy(source.target.position)
    const distance=number(settings[role+'Distance'],25,300,60)*.01
    spot.visible=true
    spot.position.subVectors(source.position,source.target.position).setLength(distance).add(spot.target.position)
    spot.angle=MathUtils.degToRad(.5*number(settings[role+'Cone'],8,144,48))
    spot.penumbra=number(settings[role+'Feather'],0,100,12)*.01
    spot.color.copy(source.color)
    spot.intensity=source.intensity*distance*distance
    if(role==='key')updateKeyFlag(spot,settings,color(settings.keyFlagColor)?settings.keyFlagColor:'#000000')
    if(!spot.castShadow)return
    spot.shadow.intensity=source.shadow.intensity
    // Retain shadow casters in front of the target and the receiving
    // surfaces behind it even when lighting a whole body from a distance.
    const camera=spot.shadow.camera
    camera.near=.02
    camera.far=distance+3
    // A constant depth-buffer offset would push the shadow several
    // millimetres away on a long throw. Use 0.06 mm at the aim point.
    spot.shadow.bias=-.00006*camera.near*camera.far/((camera.far-camera.near)*distance*distance)
    camera.updateProjectionMatrix()
  }
  function dispose(){
    if(!spot)return
    scene.remove(spot,spot.target)
    clearKeyFlag(spot)
    spot.shadow.dispose()
    spot=null
  }
  return {update,dispose,get light(){return spot?.visible?spot:source}}
}

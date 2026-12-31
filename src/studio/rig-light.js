import * as T from 'three'
import {closeLight,lightSetting,tintKey,tintLamp,tintAmbient} from './close-light.js'
import {softboxRadius} from './softbox.js'
const keyOffset=new T.Vector3(-2.45,3.2,3.25)
const rimOffset=new T.Vector3(2.2,1.4,-3.3)
const elevation=v=>T.MathUtils.radToDeg(Math.atan2(v.y,Math.hypot(v.x,v.z)))
export const defaultKeyElevation=elevation(keyOffset)
export const defaultRimElevation=elevation(rimOffset)
// Rotate a lamp about its target. Keeping the radius fixed preserves
// shadow clipping distances when switching from studio to frontal light.
function lightVector(out,offset,rotation,height){
  out.copy(offset)
  if(Number.isFinite(height)){
    const angle=T.MathUtils.degToRad(height)
    const radius=offset.length()
    out.y=0
    out.setLength(radius*Math.cos(angle))
    out.y=radius*Math.sin(angle)
  }
  return out.applyAxisAngle(T.Object3D.DEFAULT_UP,(rotation||0)*Math.PI/180)
}
export function keyVector(out,settings={},mood=settings.light){
  if(settings.realisticShading?.portrait)return lightVector(out,keyOffset,6,34)
  const height=settings.keyElevation??moods[mood]?.elevation
  const rotation=(settings.lightAngle||0)+(moods[mood]?.turn||0)
  return lightVector(out,keyOffset,rotation,Number.isFinite(height)?T.MathUtils.clamp(height,-30,80):undefined)
}
// The temporary portrait rig keeps a cool fill in the shadows and a
// narrow warm rim. Background and floor color still follow the scene.
const portraitLights={
  hemi:[0xf3f6ff,0xffdfd6,.91],key:[0xfff5ee,3.18],fill:[0xd3e3ff,.57],
  edge:[0xffebdc,2.42],back:[0xdbe5ff,1.23],rotation:12
}
export const moods={
  nocturne:{name:'Nocturne',bg:'radial-gradient(ellipse at 48% 41%, #384252 0%, #262d39 38%, #171b24 76%, #13151e 100%)',hemi:[0xeceeff,0xffece9,1.31],key:[0xfff4ea,2.38],fill:[0xd0defd,.82],edge:[0xb6e9ff,3.43],back:[0xffece7,2.2],deep:1},
  daylight:{name:'Daylight',bg:'radial-gradient(ellipse at 48% 38%,#fafafb,#e6e8ed 68%,#d6d8df 100%)',hemi:[0xfffcff,0xffede8,1.75],key:[0xfff1e8,2.3],fill:[0xe3f1ff,.38],edge:[0xfff6fa,2.2],back:[0xf1f3ff,1.1],deep:0},
  sand:{name:'Sienna',bg:'radial-gradient(ellipse at 45% 43%,#f0dbc7,#d3af9a 75%,#b89481 100%)',hemi:[0xffede8,0xffd1bb,1.5],key:[0xffe3ca,2.8],fill:[0xc3d6ff,.59],edge:[0xffede2,3.4],back:[0xffe7d8,1.7],deep:.2},
  graphite:{name:'Carbon',bg:'radial-gradient(ellipse at 49% 61%,#242731,#0e1017 65%,#08090e 100%)',hemi:[0xc7cce3,0xffeeea,1.09],key:[0xfff9ef,2],fill:[0xc7dcff,.62],edge:[0x8ecbff,4.25],back:[0xffd8b6,3.2],deep:1},
  softbox:{name:'Softbox',bg:'radial-gradient(ellipse at 49% 49%,#c5c3bf,#b8b7b3 60%,#a3a29e 100%)',
    hemi:[0xfffeff,0xfff4ed,.659],key:[0xfff5ef,3.79],fill:[0xeef5ff,.184],edge:[0xfff8f2,.402],back:[0xf2f6ff,.254],deep:.15,turn:88,rotation:11,elevation:31},
  none:{name:'None',bg:'radial-gradient(ellipse at 48% 41%, #384252 0%, #262d39 38%, #171b24 76%, #13151e 100%)',
    hemi:[0xffffff,0xffffff,0],key:[0xffffff,0],fill:[0xffffff,0],edge:[0xffffff,0],back:[0xffffff,0],deep:1}
}
// The Background tab stores 'none' to request environment lighting. Keep
// the authored lamps until a matching panorama actually illuminates the scene.
export function sceneRigLook(look,environmentReady){
  if(look.light!=='none'||(environmentReady&&look.sceneBackground?.mode==='panorama'&&look.sceneBackground.lighting))return look
  const preset=look.sceneRigPreset
  return {...look,light:preset!=='none'&&Object.hasOwn(moods,preset)?preset:'nocturne'}
}

// Optional world-space lights. Positions are in centimetres in the panel,
// intensity is in candela before exposure. Zero removes the light from
// the shader so ordinary projects retain the original light count.
export const localLights=[-1,1].map((sign,i)=>{
  const id='point'+(i+1)
  const controls=[
    ['Power','Intensity',0,20,0,'cd',.01],
    ['X','Horizontal',-300,300,sign*80,'cm',.1],
    ['Y','Height',-100,350,135,'cm',.1],
    ['Z','Depth',-300,300,60,'cm',.1]
  ].map(([suffix,label,min,max,initial,unit,step])=>({id:id+suffix,label,min,max,default:initial,unit,step}))
  return {id,label:'Point light '+(i+1),color:id+'Color',controls}
})
function updatePoint(light,fields,settings,exposure){
  const value=({id,min,max,default:fallback})=>Number.isFinite(settings[id])?
    T.MathUtils.clamp(settings[id],min,max):fallback
  const [power,x,y,z]=fields.controls.map(value)
  const tint=settings[fields.color]
  light.intensity=exposure*power
  light.visible=power>0
  light.position.set(x*.01,y*.01,z*.01)
  light.color.set(typeof tint==='string'&&/^#[0-9a-f]{6}$/i.test(tint)?tint:'#ffffff')
}

export function makeLight(scene){
  const hemi=new T.HemisphereLight();scene.add(hemi)
  function light(x,y,z){
    const l=new T.DirectionalLight()
    l.position.set(x,y,z)
    l.target.position.set(0,1,0)
    scene.add(l,l.target)
    return l
  }
  const key=light(keyOffset.x,keyOffset.y+1,keyOffset.z),fill=light(3.4,1.9,2.85)
  const edge=light(rimOffset.x,rimOffset.y+1,rimOffset.z),back=light(-2,3,-2.9)
  key.castShadow=true
  Object.assign(key.shadow.camera,{left:-1.4,right:1.4,bottom:-1.45,top:1.45,near:.1,far:10})
  key.shadow.mapSize.set(2048,2048);key.shadow.normalBias=.00195;key.shadow.bias=-.000115
  const closeKey=closeLight(scene,key),closeFill=closeLight(scene,fill,'fill')
  const points=localLights.map(({label})=>{
    const lamp=new T.PointLight(0xffffff,0,0,2)
    lamp.name=label
    scene.add(lamp)
    return lamp
  })
  const defaults=[key,fill,edge,back].map(l=>l.position.clone())
  function setMood(name='nocturne',settings={}) {
    const sceneMood=moods[name]||moods.nocturne
    // None mutes the rig without changing its light/shadow counts. Removing
    // visible lights or a spot map makes Three compile new programs for every
    // material; a zero gain keeps those GPU programs and authored values.
    const muted=name==='none'
    const m=settings.realisticShading?.portrait?portraitLights:sceneMood
    const exposure=muted?0:2**(settings.exposure||0)
    const independent=settings.rimIndependent===true
    const rim=independent?lightSetting(settings,'rimPower',100):settings.edgePower
    const gain=[settings.keyPower,settings.fillPower,rim,settings.edgePower]
    const ambient=Number.isFinite(settings.ambientPower)?T.MathUtils.clamp(settings.ambientPower,0,200)*.01:1
    // Change occluded key light independently of the fill and ambient terms.
    key.shadow.intensity=Number.isFinite(settings.keyShadow)?T.MathUtils.clamp(settings.keyShadow,0,100)*.01:.76
    hemi.visible=edge.visible=back.visible=true
    hemi.color.set(m.hemi[0]);hemi.groundColor.set(m.hemi[1]);hemi.intensity=m.hemi[2]*exposure*ambient
    key.shadow.radius=m===portraitLights||name==='softbox'?softboxRadius(key.shadow):1
    tintAmbient(hemi,settings)
    for(const [i,[l,v]] of [[key,m.key],[fill,m.fill],[edge,m.edge],[back,m.back]].entries()){
      l.color.set(v[0]);l.intensity=v[1]*(gain[i]??100)*.01*exposure
      if(l===key){
        keyVector(l.position,settings,name).add(l.target.position)
        tintKey(key,settings)
      }else if(l===fill&&settings.fillSpot===true){
        // A close fill holds its own aim and direction as the key rotates.
        keyVector(l.position,{
          lightAngle:Number.isFinite(settings.fillAngle)?settings.fillAngle:45,
          keyElevation:Number.isFinite(settings.fillElevation)?settings.fillElevation:25
        }).add(l.target.position)
      }else if(l===edge&&independent){
        // Detach the existing rim from the rig. The backlight stays linked.
        lightVector(l.position,rimOffset,lightSetting(settings,'rimAngle',0),
          lightSetting(settings,'rimElevation',defaultRimElevation)).add(l.target.position)
        tintLamp(l,settings.rimColor)
      }else {
        l.position.copy(defaults[i])
        if(m.turn)l.position.x*=-1
        l.position.applyAxisAngle(T.Object3D.DEFAULT_UP,((settings.lightAngle||0)+(m.rotation||0))*Math.PI/180)
      }
    }
    tintLamp(fill,settings.fillColor)
    points.forEach((lamp,i)=>updatePoint(lamp,localLights[i],settings,exposure))
    closeKey.update(settings)
    closeFill.update(settings)
    // Stop updating the expensive key shadow while its contribution is zero.
    // Retain its texture and shader slot, initializing once if opened muted.
    for(const lamp of new Set([key,closeKey.light])){
      lamp.shadow.autoUpdate=!muted
      if(muted)lamp.shadow.needsUpdate=!lamp.shadow.map
    }
    return sceneMood
  }
  setMood()
  return {setMood,hemi,key,fill,edge,back,points,
    get activeKey(){return closeKey.light},
    get activeFill(){return closeFill.light},
    dispose(){closeKey.dispose();closeFill.dispose();key.shadow.dispose()}}
}

// The viewport, saved thumbnail and opaque captures share the same color.
export function solidBackdrop(look){
  return typeof look.backdrop==='string'&&/^#[\da-f]{6}$/i.test(look.backdrop)?look.backdrop:null
}

// Keep only final surface differences on the fitted GLB UVs. The source
// charts, masks, neutral template coordinates and rig mappings stay local.
import {BufferAttribute,Vector2,Vector4,WebGLRenderTarget} from 'three'
import {zlibSync} from 'fflate'
import {bindSkinActions,skinMotionUnavailable} from '../skin/motion.js'
import {fidelitySettings} from '../portrait/fidelity-settings.js'
import {posedActions} from '../skin/posed-settings.js'

export const actions=[...posedActions,'depress']

// A signed square root retains one-code-value edits while spanning the
// entire display range. 128 is exact zero in every difference channel.
const code=d=>128+Math.sign(d)*Math.round(127*Math.sqrt(Math.abs(d)/255))
export function encodeResponse(rest,pose){
  const [base,detail]=rest,[color,normal]=pose,n=base.length
  const data=new Uint8Array(2*n)
  let active=false
  for(let i=0;i<n;i+=4){
    const visible=base[i+3]>0
    let changed=false
    for(let j=i;j<i+3;j++){
      const c=visible?color[j]-base[j]:0,d=visible?normal[j]-detail[j]:0
      data[j]=code(c)
      data[j+n]=code(d)
      if(c||d)changed=true
    }
    if(changed)active=true
    // Premultiply the left-side weight by response coverage. Otherwise
    // filtering at a UV island can borrow an opposite-side weight from
    // transparent texels. Keep a minimum weight for very fine creases.
    const coverage=visible?Math.max(changed?1:0,normal[i+3]):0
    data[i+3]=Math.round((base[i+3]-1)*coverage/254)
    data[i+n+3]=coverage
  }
  return active?data:null
}

// Evaluate the same fragment program that produced the GLB. The new
// uniforms are scoped to its temporary UV mesh, never the live surface.
export function expressionAtlas(stage,resolution){
  const {look,figure:{surface,body}}=stage
  if(!look?.faceFidelity||body.engine!=='epic')return
  const settings=fidelitySettings(look),names=body.head?.rawControls
  if(skinMotionUnavailable(look,settings,names))return
  const posed=surface.overrides.posed.fork(),decode=bindSkinActions(names)
  const size=Math.min(512,Math.max(128,Math.floor(resolution)))
  const procedural=settings.skinMotionProcedural
  const layers=[],clips=new Map()
  function bake(renderer,mesh,camera,dilate){
    const mat=mesh.material,u=mat.uniforms
    const target=new WebGLRenderTarget(size,size,{depthBuffer:false,stencilBuffer:false})
    const previous=renderer.getRenderTarget()
    const gain=new Vector4()
    Object.assign(u,posed.uniforms,{skinMotionGain:{value:gain},skinMotionView:{value:0}})
    u.bakeTile.value.set(2,0)
    function render(action){
      const one=name=>Number(action===name)
      const row=Object.fromEntries(actions.map(name=>[name,one(name)]))
      posed.update(look,{left:row,right:row})
      if(action&&!procedural&&!posed.uniforms.poseCount.value)return
      const vector=start=>new Vector4(...actions.slice(start,start+4).map(one))
      for(const side of ['L','R']){
        u['motionUpper'+side]={value:vector(0)}
        u['motionLower'+side]={value:vector(4)}
      }
      u.motionDepress={value:new Vector2(one('depress'),one('depress'))}
      gain.set(settings.skinMotionColor*.01,settings.skinMotionRelief*.01,procedural?1:0,action?1:0)
      const pair=[6,7].map(output=>{
        u.bakeOutput.value=output
        mat.uniformsNeedUpdate=true
        renderer.render(mesh,camera)
        const result=new Uint8Array(size*size*4)
        renderer.readRenderTargetPixels(target,0,0,size,size,result)
        return result
      })
      dilate?.(pair,size,size,Math.ceil(size/185))
      return pair
    }
    try{
      renderer.setRenderTarget(target)
      const rest=render(null)
      if(!rest[0].some((v,i)=>i%4===3&&v))throw Error('Could not bake facial expression detail.')
      for(const name of actions){
        const result=render(name)
        if(!result)continue
        const bytes=encodeResponse(rest,result)
        if(bytes)layers.push({name,data:zlibSync(bytes,{level:2})})
      }
    }finally{
      renderer.setRenderTarget(previous)
      target.dispose()
    }
  }
  function sample(raw,time,name='Expression mix'){
    if(!layers.length)return
    const weights=decode(raw)
    if(!clips.has(name))clips.set(name,{name,times:[],values:[]})
    const clip=clips.get(name)
    clip.times.push(time)
    for(const layer of layers)clip.values.push(weights.left[layer.name],weights.right[layer.name])
  }
  function write(writer){
    if(!layers.length)return
    const store=bytes=>writer.processBufferView(new BufferAttribute(bytes,1),5121,0,bytes.length).id
    const tracks=[]
    for(const {name,times,values} of clips.values()){
      if(!values.some(Boolean))continue
      const frames=Float32Array.from([...times,...values])
      tracks.push({name,count:times.length,view:store(new Uint8Array(frames.buffer))})
    }
    const manifest={version:1,size,tracks,actions:layers.map(({name,data})=>({name,view:store(data),bytes:data.length}))}
    ;(writer.json.asset.extras??={}).faceSkin=manifest
  }
  return {bake,sample,write,get active(){return layers.length>0}}
}

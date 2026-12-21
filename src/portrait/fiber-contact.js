import * as T from 'three'
import {fiberPoseGLSL,poseMark} from './fiber-pose.js'
import {groomVisibility} from './fiber-visibility.js'
import {fiberState} from './fiber-light.js'

const inspection=new WeakMap()

// Small local contact marks follow the face even on a fully shaved layer.
// Draw on the skin before transparent strands, without a new skin sampler.
// Export bakes use the same roots and linear pigment, not these preview quads.
export function follicleMesh(face,name){
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,premultipliedAlpha:true,blending:T.MultiplyBlending,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
    uniforms:{rootStrength:{value:0},stubbleShade:{value:0},inspect:{value:false}},
    vertexShader:`
      #ifdef FIBER_POSE
        ${fiberPoseGLSL}
      #endif
      attribute vec3 attenuation;
      varying vec2 disk;
      varying vec3 ink;
      void main(){
        disk=uv*2.-1.;
        ink=attenuation;
        #ifdef FIBER_POSE
          ${poseMark}
        #else
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        #endif
      }`,
    fragmentShader:`
      uniform float rootStrength,stubbleShade;
      uniform bool inspect;
      varying vec2 disk;
      varying vec3 ink;
      void main(){
        float r2=dot(disk,disk);
        if(inspect){
          float alpha=1.-smoothstep(.01,.105,r2);
          gl_FragColor=vec4(vec3(1.,.17,.01)*alpha,alpha);
          return;
        }
        // Compact shaft opening and broader, cooler pigment under skin.
        // As a root falls below one pixel, widen and reduce its peak.
        float area=1.+4.*dot(fwidth(disk),fwidth(disk));
        float core=exp(-r2*58./area)/area;
        float recess=1.-smoothstep(.0,.13,r2);
        float halo=1.-smoothstep(.0,1.,r2);
        vec3 tint=vec3(.15,.105,.072)*stubbleShade*halo;
        tint+=rootStrength*(.38*core+.1*recess);
        gl_FragColor=vec4(max(vec3(.13),1.-ink*tint),1.);
      }`
  })
  const mesh=new T.Mesh(new T.BufferGeometry(),material)
  mesh.name=name+' follicles'
  mesh.userData.portraitPreview=true
  mesh.renderOrder=-1
  mesh.frustumCulled=false
  face.add(mesh)
  return mesh
}

export function tintFollicle(attenuation,i,c,diameterMm,cut){
  const amount=(cut?1.32:1)*Math.min(1.32,diameterMm/.09)
  const r=amount*(1-Math.sqrt(c.r)),g=amount*(1-Math.sqrt(c.g)),b=amount*(1-Math.sqrt(c.b))
  for(let k=4*i;k<4*i+4;k++)attenuation.setXYZ(k,r,g,b)
}

export function poseFollicle(quad,i,p,forward,side,radius){
  for(let j=0;j<4;j++){
    const x=j<2?-radius:radius,y=j%2?radius:-radius
    quad.setXYZ(i*4+j,p.x+x*forward.x+y*side.x,p.y+x*forward.y+y*side.y,p.z+x*forward.z+y*side.z)
  }
}

// Place shaved quads after those with exposed shafts. In Roots view the
// shaft shader draws its own orange root, leaving only cut follicles here.
// In shaded mode brow contact is baked and previewed only for shaved roots.
export function showFollicles(dots,look,layer,{roots,shavedRoots}){
  const visibility=look[groomVisibility]
  const {rootStrength,stubbleShade}=dots.material.uniforms
  const solo=visibility?.folliclesOnly===true
  const enabled=visibility?.[layer]!==false
  const show=visibility?.follicles!==false&&(enabled||solo)
  const residual=visibility?.stubble??visibility?.follicles??true
  const lower=layer==='beard'||layer==='mustache'
  rootStrength.value=show?look[layer+'RootShadow']*.01:0
  stubbleShade.value=lower&&residual&&(enabled||visibility?.stubbleOnly)?look.beardStubbleShade*.01:0
  const start=layer==='brow'&&!solo?6*roots.length:0
  const shaded=rootStrength.value+stubbleShade.value>0
  const marking=look.fiberDebug==='roots'&&shavedRoots.length>0
  if(look.fiberDebug==='off'){
    inspection.delete(dots)
    display(dots,start,shaded,false)
  }else{
    inspection.set(dots,{start,shaded})
    display(dots,marking?6*roots.length:start,show&&marking,marking)
  }
}

function display(dots,start,visible,marking){
  const count=dots.geometry.index.count-start
  dots.geometry.setDrawRange(start,count)
  dots.material.uniforms.inspect.value=marking
  dots.material.blending=marking?T.NormalBlending:T.MultiplyBlending
  dots.visible=count>0&&visible
}

// Output uses the posed meshes, including shaved follicles, without changing
// the project, replaying a frame or invalidating the live brush selection.
export function suspendFiberInspection(...figures){
  const restore=[]
  for(const figure of figures)figure?.portrait?.face?.traverse(obj=>{
    const debug=fiberState(obj)?.fiberDebug
    if(debug?.value){
      const saved=debug.value
      debug.value=0
      restore.push(()=>{debug.value=saved})
    }
    const normal=inspection.get(obj)
    if(normal){
      const {start}=obj.geometry.drawRange,visible=obj.visible,marking=obj.material.uniforms.inspect.value
      display(obj,normal.start,normal.shaded,false)
      restore.push(()=>display(obj,start,visible,marking))
    }
  })
  return ()=>{for(const undo of restore)undo()}
}

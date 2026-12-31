// Photo-based finite dome + flat ground, not a reconstructed 3D environment.
// The screen-space pass uses world rays so crop near/far planes cannot cut it.
import {Euler,Matrix3,Matrix4,Mesh,PlaneGeometry,ShaderMaterial,Vector2,Vector3,MathUtils} from 'three'

// Three's equirectangular/PMREM background and IBL use negated Euler angles
// in the same order, not a generic inverse of the forward Euler matrix.
export function panoramaOrientation(settings={},sign=1){
  const angle=n=>sign*MathUtils.degToRad(n??0)
  return new Euler(angle(settings.pitch),angle(settings.rotation),angle(settings.roll),'YXZ')
}
export function panoramaSampleMatrix(settings){
  return new Matrix3().setFromMatrix4(new Matrix4().makeRotationFromEuler(panoramaOrientation(settings,-1)))
}
export function projectGroundRay(origin,direction,{cameraHeightMeters:height,radiusMeters:radius,groundOffsetMeters:ground,placementXMeters=0,placementYMeters=0}){
  const d=new Vector3(...direction).normalize(),p=new Vector3(...origin).add(new Vector3(placementXMeters,-height-ground,placementYMeters))
  if(origin[1]<ground)return d
  const b=p.dot(d),disc=b*b-p.lengthSq()+radius*radius
  if(disc<0)return d
  const exit=-b+Math.sqrt(disc),entry=Math.max(0,-b-Math.sqrt(disc))
  if(exit<=0)return d
  const floor=d.y<-.000001?(ground-origin[1])/d.y:Infinity
  return p.addScaledVector(d,floor>=entry&&floor<exit?floor:exit).normalize()
}

const vertexShader=`
  varying vec2 screen;
  void main(){screen=position.xy;gl_Position=vec4(position.xy,1.,1.);}
`
const fragmentShader=`
  varying vec2 screen;
  uniform mat4 invProjection,cameraWorld;
  uniform bool orthoProjection;
  uniform sampler2D panorama;
  uniform float height,radius,ground,brightness,nearPlane;
  uniform vec2 placement;
  uniform mat3 panoramaRotation;
  const float PI=3.141592653589793;
  vec3 unproject(float z){
    vec4 p=invProjection*vec4(screen,z,1.);
    return (cameraWorld*vec4(p.xyz/p.w,1.)).xyz;
  }
  vec3 projected(vec3 origin,vec3 d){
    vec3 p=origin+vec3(placement.x,-height-ground,placement.y);
    if(origin.y<ground)return d;
    float b=dot(p,d),disc=b*b-dot(p,p)+radius*radius;
    if(disc<0.)return d;
    float root=sqrt(disc),t=-b+root,entry=max(0.,-b-root);
    if(t<=0.)return d;
    if(d.y<-.000001){
      float f=(ground-origin.y)/d.y;
      if(f>=entry&&f<t)t=f;
    }
    return normalize(p+t*d);
  }
  vec3 samplePano(vec3 d){
    d=normalize(d);
    d=panoramaRotation*d;
    vec2 uv=vec2(fract(.5+atan(d.z,d.x)/(2.*PI)),.5+asin(clamp(d.y,-1.,1.))/PI);
    return texture2D(panorama,uv).rgb;
  }
  void main(){
    vec3 nearPoint=unproject(-1.),midPoint=unproject(0.);
    vec3 d=normalize(midPoint-nearPoint);
    vec3 origin=orthoProjection?nearPoint-d*nearPlane:cameraWorld[3].xyz;
    if(!orthoProjection)d=normalize(midPoint-origin);
    vec3 ray=projected(origin,d);
    vec3 col=samplePano(ray);
    gl_FragColor=vec4(col*brightness,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

const grounds=new WeakMap()
export function groundedProjection(scene){
  const uniforms={invProjection:{value:new Matrix4()},cameraWorld:{value:new Matrix4()},orthoProjection:{value:false},nearPlane:{value:.01},
    panorama:{value:null},height:{value:1.55},radius:{value:8},ground:{value:0},placement:{value:new Vector2()},panoramaRotation:{value:new Matrix3()},brightness:{value:1}}
  const material=new ShaderMaterial({uniforms,vertexShader,fragmentShader,depthTest:false,depthWrite:false})
  const mesh=new Mesh(new PlaneGeometry(2,2),material)
  mesh.name='Grounded panorama';mesh.frustumCulled=false;mesh.renderOrder=-1000000;mesh.visible=false
  // Exclude the photographic backdrop from geometric bounding-box queries.
  mesh.userData.sceneBackground=true
  mesh.onBeforeRender=(_renderer,_scene,camera)=>{
    uniforms.invProjection.value.copy(camera.projectionMatrixInverse)
    uniforms.cameraWorld.value.copy(camera.matrixWorld)
    uniforms.orthoProjection.value=!!camera.isOrthographicCamera
    uniforms.nearPlane.value=camera.near
  }
  scene.add(mesh);grounds.set(scene,mesh)
  return {
    apply(texture,settings){
      mesh.visible=!!texture
      uniforms.panorama.value=texture
      if(!texture)return
      uniforms.height.value=settings.cameraHeightMeters
      uniforms.radius.value=settings.radiusMeters
      uniforms.ground.value=settings.groundOffsetMeters
      uniforms.placement.value.set(settings.placementXMeters??0,settings.placementYMeters??0)
      uniforms.panoramaRotation.value.copy(panoramaSampleMatrix(settings))
      uniforms.brightness.value=settings.brightness/100
    },
    dispose(){grounds.delete(scene);mesh.removeFromParent();mesh.geometry.dispose();material.dispose()}
  }
}
export function hasSceneBackground(scene){return !!(scene?.background||grounds.get(scene)?.visible)}
export function suspendSceneBackground(scene){
  if(!scene)return ()=>{}
  const mesh=grounds.get(scene),visible=mesh?.visible,background=scene.background
  scene.background=null
  if(mesh)mesh.visible=false
  return ()=>{scene.background=background;if(mesh)mesh.visible=visible}
}

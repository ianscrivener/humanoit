import * as T from 'three'
import {garmentMeshes} from './garment-meshes.js'
import {panoramaDefaults} from './background-settings.js'

export function footwear(group,preview){
  return garmentMeshes(group,preview,'feet').map(mesh=>mesh.geometry)
}

// Orthographic silhouette with exponential height rejection. Short and long
// kernels supply the hard contact and the much broader ambient shadow.
export function createFloor(renderer,scene,{closeUp=false,key}={}) {
  const side=closeUp?1.9:3.7,sz=closeUp?1536:768
  const rt=n=>new T.WebGLRenderTarget(n,n,{minFilter:T.LinearFilter,magFilter:T.LinearFilter,depthBuffer:false})
  const source=rt(sz),tmp=rt(sz),tight=rt(sz),loose=rt(sz/2)
  const top=new T.OrthographicCamera(-side/2,side/2,side/2,-side/2,.01,5)
  top.position.set(0,3,0);top.up.set(0,0,-1);top.lookAt(0,0,0)
  const project=new T.ShaderMaterial({
    side:T.DoubleSide,transparent:true,blending:T.CustomBlending,blendEquation:T.MaxEquation,
    blendSrc:T.OneFactor,blendDst:T.OneFactor,depthWrite:false,depthTest:false,
    vertexShader:`varying float h; void main(){
      vec4 w=modelMatrix*vec4(position,1.0);h=max(0.,w.y);
      gl_Position=projectionMatrix*viewMatrix*w;
    }`,
    fragmentShader:`varying float h;
      void main(){gl_FragColor=vec4(exp(-h*${closeUp?210:48}.),exp(-h*3.65),exp(-h*${closeUp?"22.0":"7.5"}),0.);}`
  })
  // Store the oblique silhouette in the spare alpha channel. The Max blend
  // keeps the overhead contact masks intact and both soften in the same passes.
  const cast=project.clone()
  const direction=new T.Vector3()
  cast.uniforms.slope={value:new T.Vector2()}
  cast.vertexShader=`uniform vec2 slope;
    varying float h;
    void main(){
      vec4 w=modelMatrix*vec4(position,1.);
      h=max(0.,w.y);
      w.xz-=slope*h;
      gl_Position=projectionMatrix*viewMatrix*w;
    }`
  cast.fragmentShader=`varying float h;
    void main(){gl_FragColor=vec4(0.,0.,0.,exp(-h*1.85));}`
  const sourceScene=new T.Scene(),caster=new T.Mesh(undefined,project)
  caster.frustumCulled=false;sourceScene.add(caster)
  const texCam=new T.OrthographicCamera(-1,1,1,-1,0,1)
  const blur=new T.ShaderMaterial({
    uniforms:{image:{value:null},d:{value:new T.Vector2()}},
    vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`uniform sampler2D image;uniform vec2 d;varying vec2 v;
    void main(){vec4 col=vec4(0.);float sum=0.;
      for(int i=-12;i<=12;i++){
        float x=float(i)/12.;float w=exp(-4.*x*x);
        col+=w*texture2D(image,v+x*d);
        sum+=w;
      }
      gl_FragColor=col/sum;
    }`
  })
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),blur)
  const surface=new T.ShaderMaterial({
    uniforms:{nearMap:{value:tight.texture},farMap:{value:loose.texture},deep:{value:1},guides:{value:1},
      contactMap:{value:source.texture},contactDetail:{value:0},matteFloor:{value:0},photoGround:{value:false},photoShadowStrength:{value:panoramaDefaults.groundShadowStrength/100},
      shoes:{value:false},keyShadow:{value:0},center:{value:new T.Vector2()},radius:{value:new T.Vector2()}},
    transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetUnits:1,
    // A flat receiver has zero projected area in front and side elevation.
    // Turn its far end into a shallow studio sweep, easing back to the usual
    // flat ground as the camera rises. Keep the subject and camera untouched.
    vertexShader:`varying vec2 v;
      varying float sweep;
      varying float fade;
      uniform bool shoes,photoGround;
      uniform vec2 center,radius;
      void main(){
        v=uv;
        vec4 point=modelViewMatrix*vec4(position,1.);
        float pitch=viewMatrix[1].z;
        sweep=shoes&&isOrthographic&&!photoGround?1.-smoothstep(0.,.17,pitch):0.;
        fade=mix(1.,smoothstep(-.035,0.,pitch),sweep);
        vec2 axis=vec2(viewMatrix[0].z,viewMatrix[2].z);
        float depth=modelViewMatrix[3].z-point.z+dot(axis,center);
        float pivot=dot(abs(axis),radius)*.36;
        point.y+=sweep*(.0015+.047*(depth+pivot)+.20*max(0.,depth)*max(0.,depth));
        // In an elevation the whole receiver can overlap the farther foot.
        // Move it behind the subject without changing its ortho projection.
        point.z-=sweep*${side};
        gl_Position=projectionMatrix*point;
      }`,
    fragmentShader:`varying vec2 v;
      varying float sweep;
      varying float fade;
      uniform sampler2D nearMap,farMap;uniform float deep,guides,keyShadow;
      uniform sampler2D contactMap;
      uniform float contactDetail,matteFloor,photoShadowStrength;
      uniform bool photoGround;
      void main(){
        vec2 p=(v-.5)*${side};
        float r=length(p);
        vec4 t=texture2D(nearMap,v);
        vec4 f=texture2D(farMap,v);
        float shadow=clamp(${closeUp?".61*t.r+.19*t.b+.14*f.g":".84*t.r+.34*t.b+.59*f.g"},0.,.97);
        if(contactDetail>0.){
          // Reuse the original projection before its two blur kernels.
          // Squaring the height falloff keeps the darkest band under
          // touching pads and opens space beneath an elevated heel.
          float local=texture2D(contactMap,v).r;
          float close=.38*local*local+.49*t.r*t.r;
          float focused=min(.97,close+.20*t.b+.34*f.g);
          shadow=mix(shadow,focused,contactDetail);
        }
        if(sweep>0.){
          // At grazing angles many centimetres of ground collapse into a
          // pixel. Filter along that axis. The ratio of height falloffs
          // distinguishes a raised sole from partial coverage at its edge.
          vec2 d=vec2(viewMatrix[0].z,-viewMatrix[2].z)*(.042/${side});
          vec4 soft=.32*t+.22*(texture2D(nearMap,v+d)+texture2D(nearMap,v-d))
            +.12*(texture2D(nearMap,v+2.*d)+texture2D(nearMap,v-2.*d));
          float pressure=clamp(t.r/max(.001,t.g),0.,1.);
          float contact=min(.96,.75*soft.r*pressure+.28*soft.b+.63*f.g);
          float projected=mix(f.a,soft.a,.45*smoothstep(.015,.24,f.g));
          shadow=mix(shadow,contact+keyShadow*projected*(1.-contact),sweep);
        }
        if(photoGround){
          gl_FragColor=vec4(0.,0.,0.,fade*clamp(shadow*photoShadowStrength,0.,.97)*smoothstep(0.,.24,${closeUp?.91:1.8}-r));
          return;
        }
        float glow=exp(-dot(p,p)*1.65);
        vec3 dark=mix(vec3(.62,.64,.71),vec3(.024,.028,.045),deep);
        vec3 lit=mix(vec3(.92,.94,.98),vec3(.71,.76,.84),deep);
        float a=exp(-dot(p,p)*mix(1.95,1.6,deep))*(.4+.36*deep);
        vec3 base=mix(dark,lit,glow);
        if(matteFloor>0.){
          float pool=.19+.105*exp(-12.*dot(p-vec2(.17,.04),p-vec2(.17,.04)));
          base=mix(base,vec3(1.,.92,.86)*pool,matteFloor);
          a=mix(a,.99,matteFloor);
        }
        float grid=1.-smoothstep(0.,.6*fwidth(r)+.0005,abs(r-.676));
        float ring=guides*(1.-sweep)*.22*grid;
        float opacity=1.-(1.-a)*(1.-ring)*(1.-shadow);
        vec3 result=mix(base,lit,ring/(ring+a+.00001));
        result=mix(result,vec3(.035,.035,.064),shadow/max(.0001,opacity));
        gl_FragColor=vec4(result,fade*opacity*smoothstep(0.,.24,${closeUp?.91:1.8}-r));
      }`
  })
  const floor=new T.Mesh(new T.PlaneGeometry(side,side,48,48),surface)
  floor.rotation.x=-Math.PI/2;floor.position.y=closeUp?0:-.0015;floor.renderOrder=-2;scene.add(floor)
  const offset=floor.position.y
  const bounds=new T.Box3(),temp=new T.Box3()
  function refresh(geometry,group,preview) {
    caster.geometry=geometry
    const shoes=group?footwear(group,preview):[]
    while(sourceScene.children.length>shoes.length+1)sourceScene.remove(sourceScene.children.at(-1))
    let ground=0
    bounds.makeEmpty()
    for(const [i,shoe] of shoes.entries()){
      const extra=sourceScene.children[i+1]
      if(extra)extra.geometry=shoe
      else{
        const mesh=new T.Mesh(shoe,project)
        mesh.frustumCulled=false
        sourceScene.add(mesh)
      }
      // Playback rewrites positions in place without recomputing bounds.
      // Preserve any lift of the bare feet above the original ground.
      bounds.union(temp.setFromBufferAttribute(shoe.attributes.position))
      ground=Math.min(ground,bounds.min.y-Math.max(0,geometry.boundingBox.min.y))
    }
    // Move only the contact plane and its projection, never the rig.
    floor.position.y=ground+offset
    sourceScene.position.y=-ground
    surface.uniforms.shoes.value=!!shoes.length
    if(shoes.length){
      const {min,max}=bounds
      surface.uniforms.center.value.set((min.x+max.x)/2,(min.z+max.z)/2)
      surface.uniforms.radius.value.set((max.x-min.x)/2,(max.z-min.z)/2)
    }
    const power=surface.uniforms.keyShadow
    power.value=0
    if(shoes.length&&key){
      direction.subVectors(key.position,key.target.position).normalize()
      const y=Math.max(.2,direction.y)
      cast.uniforms.slope.value.set(direction.x/y,direction.z/y)
      power.value=.54*T.MathUtils.smoothstep(direction.y,0,.35)*Math.min(1,key.intensity/2)
    }
    for(const contact of sourceScene.children){
      let shadow=contact.children[0]
      if(!shadow&&power.value){
        shadow=new T.Mesh(contact.geometry,cast)
        shadow.frustumCulled=false
        contact.add(shadow)
      }
      if(shadow){shadow.visible=power.value>0;shadow.geometry=contact.geometry}
    }
    const oldTarget=renderer.getRenderTarget(),alpha=renderer.getClearAlpha()
    const color=renderer.getClearColor(new T.Color())
    renderer.setClearColor(0,0);renderer.setRenderTarget(source);renderer.render(sourceScene,top)
    function pass(src,target,x,y){
      blur.uniforms.image.value=src.texture
      blur.uniforms.d.value.set(x/side,y/side)
      renderer.setRenderTarget(target);renderer.render(quad,texCam)
    }
    const near=closeUp?.007:.03,far=closeUp?.145:.278
    pass(source,tmp,near,0);pass(tmp,tight,0,near)
    pass(tight,tmp,far,0);pass(tmp,loose,0,far)
    renderer.setRenderTarget(oldTarget)
    renderer.setClearColor(color,alpha)
  }
  function destroy(){
    floor.removeFromParent()
    for(const obj of [floor.geometry,quad.geometry,project,cast,blur,surface,tight,tmp,loose,source])obj.dispose()
  }
  return {floor,surface,refresh,destroy}
}

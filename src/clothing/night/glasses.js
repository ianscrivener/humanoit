import {BackSide,DoubleSide,MeshPhysicalMaterial,Vector3} from 'three'
import {headFrame} from '../../head/projection.js'

// The fitted nose rests and earpieces need closer support than loose cloth.
export const clearance=.001

// Glossy black acetate with a trace of warm brown visible through the bevel.
const polished={normalStrength:0,weaveContrast:0,weaveNormalStrength:0,roughness:.195}
export const regions={
  whole:{name:'Frame',fabric:'leather',color:'#150906',fit:{scale:100,height:50,offset:4},material:polished},
  temples:{name:'Temples',fabric:'leather',color:'#120a0c',material:polished},
  lenses:{name:'Lenses',fabric:'woven',color:'#4b4148',material:{...polished,opacity:.073,roughness:.084}},
  hardware:{name:'Hinges and rivets',fabric:'woven',color:'#dbd9d2',material:{...polished,metalness:.78,roughness:.178}}
}

// Use the same opaque scene sampler as the portrait's eye occlusion pass.
// Back-side shadows keep the key from projecting opaque discs onto the eyes.
export function materialFor(region){
  if(region==='whole')return new MeshPhysicalMaterial({
    side:DoubleSide,transmission:.095,thickness:.003,ior:1.48
  })
  if(region==='lenses')return new MeshPhysicalMaterial({
    side:DoubleSide,shadowSide:BackSide,forceSinglePass:true,transmission:1,thickness:.0018,ior:1.53
  })
}

// Resolve the real studio lights as finite emitters on the polished bevel.
// The reflection follows each source as the user moves the lighting rig.
const reflection=/* glsl */`
  vec3 reflectedRay=reflect(-geometryViewDir,normal);
  vec3 panelLight=vec3(0.);
  vec3 reflectedAmbient=vec3(0.);
  vec3 glint=vec3(0.);
  // The polished bevel may be smaller than a display pixel. Integrate the
  // emitter footprint over the local normal variation to retain a thin glint.
  vec3 variation=fwidth(normal);
  float variance=.019+min(.19,.075*dot(variation,variation));
  #if NUM_HEMI_LIGHTS > 0
    for(int k=0;k<NUM_HEMI_LIGHTS;k++){
      HemisphereLight source=hemisphereLights[k];
      float height=.5+.5*dot(source.direction,reflectedRay);
      reflectedAmbient+=mix(source.groundColor,source.skyColor,height)*RECIPROCAL_PI;
    }
  #endif
  #if NUM_DIR_LIGHTS > 0
    float edgeBlur=.019+roughnessFactor*roughnessFactor*.73;
    for(int k=0;k<NUM_DIR_LIGHTS;k++){
      vec3 source=directionalLights[k].direction;
      vec3 up=viewMatrix[1].xyz;
      if(abs(dot(source,up))>.999)up=viewMatrix[2].xyz;
      vec3 axis=normalize(cross(source,up));
      vec2 uv=vec2(dot(reflectedRay,axis),dot(reflectedRay,cross(axis,source)));
      vec2 halfArea=vec2(.29,.38);
      vec2 edge=1.-smoothstep(halfArea-edgeBlur,halfArea+edgeBlur,abs(uv));
      vec3 halfRay=source+geometryViewDir;
      float facing=saturate(dot(normal,halfRay)*inversesqrt(max(.0001,dot(halfRay,halfRay))));
      float lobe=exp((facing-1.)/variance)*pow(.014/variance,.6);
      glint+=directionalLights[k].color*lobe*saturate(dot(normal,source));
      panelLight+=edge.x*edge.y*directionalLights[k].color*smoothstep(.56,.85,dot(reflectedRay,source));
    }
  #endif
  float cosine=saturate(abs(dot(normal,geometryViewDir)));
  float fresnel=.044+.956*pow(1.-cosine,5.);
  float gloss=1.-smoothstep(.13,.65,roughnessFactor);
`

// A gently bowed, low-power lens. Trace the entry refraction through its
// physical thickness and reproject that exit point for either camera type.
const optics=/* glsl */`
  #ifdef USE_TRANSMISSION
    material.transmissionAlpha=1.;
    if(g_diagnostic==0){
      vec3 ray=refract(-geometryViewDir,normal,1./ior);
      float pathLength=thickness/max(.5,abs(dot(normal,ray)));
      vec4 clip=projectionMatrix*vec4(-vViewPosition+ray*pathLength,1.);
      vec2 screen=clip.xy/clip.w*.5+.5;
      vec4 behind=textureLod(transmissionSamplerMap,clamp(screen,0.,1.),max(0.,roughnessFactor-.1)*4.);
      float tint=diffuseColor.a;
      float visibility=min(1.,18.*tint);
      // A clear, uncoated bevel borders the anti-reflective lens.
      float bevel=smoothstep(.002,.07,vOcclusion);
      float spec=min(.92,fresnel*mix(.45+.55*pow(1.-cosine,2.),1.,bevel));
      vec3 filterColor=mix(vec3(1.),diffuseColor.rgb,tint);
      vec3 glass=behind.rgb*filterColor*(1.-spec)+((panelLight+mix(.6,5.6,bevel)*glint)*gloss+reflectedAmbient)*spec;
      totalDiffuse=mix(glass,totalDiffuse,tint*tint);
      totalSpecular*=mix(.3,.91,bevel);
      diffuseColor.a=visibility*max(behind.a,max(tint,spec));
    }
  #endif
`
// Keep the live preview policy out of the serialized material and shader key.
const previewParts=new WeakMap()
export function previewPart(material){return previewParts.get(material)}

export function finish(material,region){
  const lens=region==='lenses',metal=region==='hardware'
  if(lens||region==='whole')previewParts.set(material,region)
  const fabric=material.onBeforeCompile
  // The thin cheek wall transmits more light than the bridge and hinges.
  // Filter the scene through the resin, with a diffuse fallback for renderers
  // that disable transmission. A dyed material changes the filter as well.
  const amber=region==='whole'?`
    // The rear face of a closed rim must not occlude its own background
    // during the extra double-sided transmission pass.
    #if defined(USE_TRANSMISSION) && defined(FLIP_SIDED)
      discard;
    #endif
    if(g_kind==FAB_LEATHER){
      float thin=1.-smoothstep(.052,.41,vOcclusion);
      vec3 dye=saturate(diffuseColor.rgb);
      vec3 pigment=dye/max(.0001,max(dye.r,max(dye.g,dye.b)));
      vec3 incoming=reflectedAmbient;
      #ifdef USE_TRANSMISSION
        vec3 ray=refract(-geometryViewDir,normal,1./ior);
        vec4 clip=projectionMatrix*vec4(-vViewPosition+ray*thickness,1.);
        vec2 uv=clamp(.5+.5*clip.xy/clip.w,0.,1.);
        vec4 substrate=textureLod(transmissionSamplerMap,uv,1.3);
        incoming=mix(incoming,substrate.rgb,.69*substrate.a);
      #endif
      // Absorption relative to a 2.5 mm sample through the 3 mm rim.
      float opticalPath=1.2*inversesqrt(.54+.46*cosine*cosine);
      vec3 transport=(sqrt(dye)-dye)*(.14+1.48*pow(pigment,vec3(.87)));
      vec3 filterColor=pow(transport,vec3(opticalPath));
      totalDiffuse+=incoming*filterColor*thin*gloss*(1.-fresnel);
    }
  `:''
  const key=material.customProgramCacheKey()
  material.customProgramCacheKey=()=>key+'-acetate-3-'+region
  material.onBeforeCompile=shader=>{
    fabric(shader)
    const finishMetal=`
      if(g_diagnostic==0)totalSpecular+=glint*gloss*metalnessFactor*1.9;
    `
    shader.fragmentShader=shader.fragmentShader.replace('#include <transmission_fragment>',reflection+(lens?optics:metal?finishMetal:`
      #ifdef USE_TRANSMISSION
        material.transmissionAlpha=1.;
      #endif
      if(g_diagnostic==0){
        ${amber}
        totalSpecular+=(panelLight*1.29+glint*4.65+.09*reflectedAmbient)*fresnel*gloss;
      }
    `))
  }
}

// The outside arc sweeps into the bridge. Paired Beziers let the thickness
// grow at the hinge, taper around the cheek and widen again at the nose.
// Sample the same stations for every frame size so the fit can deform in place.
function contours(){
  const profile=[]
  let a=[10.4,-.25],b=[6.8,1.6]
  function arc(n,p,q,r,s,t,u){
    const cubic=(a,b,c,d,v,w)=>a*w**3+3*b*v*w*w+3*c*w*v*v+d*v**3
    for(let i=0;i<n;i++){
      const v=i/n,w=1-v
      profile.push([0,1].map(k=>cubic(a[k],p[k],q[k],r[k],v,w))
        .concat([0,1].map(k=>cubic(b[k],s[k],t[k],u[k],v,w))))
    }
    a=r;b=u
  }
  arc(15,[14,2.8],[23.1,6.46],[35,6.46], [13.7,5.2],[22.7,9.55],[35.5,9.55])
  arc(13,[48,6.46],[58.8,4.82],[62.18,1.18], [48,9.55],[66,7.97],[72,7.82])
  arc(8,[63.42,-.15],[64.16,-1.97],[64.24,-3.82], [75.17,7.71],[75.79,4.62],[74.19,.93])
  arc(7,[64.32,-6.26],[64.06,-9.31],[63.31,-13.85], [72.55,-3.37],[68.14,-2.91],[67.13,-10.41])
  arc(10,[61.84,-22.75],[58.71,-28.04],[51.49,-30.66], [65.43,-21.47],[62.72,-29.92],[52.6,-33.24])
  arc(9,[47.55,-32.07],[44.2,-33],[37.1,-33], [47.99,-34.77],[43.9,-35.46],[37.1,-35.46])
  arc(16,[21.83,-33],[17.2,-28.96],[12.87,-18.6], [19.38,-35.46],[13.37,-30.52],[8.76,-18.21])
  arc(10,[10.1,-12.4],[9.7,-8.7],[9.2,-5.2], [6.72,-12.97],[6.13,-8.9],[4.15,-7.59])
  const bridge=profile.length
  arc(5,[8.98,-3.7],[8.8,-1.33],[10.4,-.25], [4.34,-4.38],[4.76,.45],[6.8,1.6])
  return {profile,bridge}
}
const {profile,bridge}=contours()
// Normal distance across the wall, accounting for station spacing along
// the two different curves. The bridge and hinge blocks trap more light.
const wall=profile.map(([x,y,a,h],i)=>{
  const [x0,y0]=profile[(i+profile.length-1)%profile.length]
  const [x1,y1]=profile[(i+1)%profile.length]
  const dx=x1-x0,dy=y1-y0
  return Math.abs(dx*(h-y)-dy*(a-x))/Math.hypot(dx,dy)
})

// Eyewire cross section, from the lens channel over the front to the back.
const rim=[[0,.94],[.018,1.19],[.078,1.41],[.17,1.52],[.36,1.59],[.61,1.58],[.78,1.51],
  [.9,1.35],[.975,1.16],[1,.9],[1,-1.05],[.975,-1.35],[.89,-1.57],[.72,-1.64],[.23,-1.64],
  [.08,-1.52],[.015,-1.25],[0,-1]]
const square=[[-1,.74],[-.96,.89],[-.86,.98],[-.7,1],[.7,1],[.86,.98],[.96,.89],[1,.74],
  [1,-.74],[.96,-.89],[.86,-.98],[.7,-1],[-.7,-1],[-.86,-.98],[-.96,-.89],[-1,-.74]]
const bell=v=>Math.exp(-v*v)
const circle=Array.from({length:20},(_,i)=>[Math.cos(-i*Math.PI/10),Math.sin(-i*Math.PI/10)])

// Subdivide the longer spans at fixed intervals. This keeps each arm
// flexible enough to hug the head while the fit slider is dragged.
function bow(stations){
  const path=[]
  const span=(p,q)=>Math.max(1e-6,Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2]))
  for(let i=0;i<stations.length-1;i++){
    const a=stations[i],b=stations[i+1]
    path.push(a)
    const n=a[5]??1
    if(n===1)continue
    const prev=stations[i-1],next=stations[i+2],d=span(a,b)
    const lo=d/(span(prev,a)+d),hi=d/(span(b,next)+d)
    for(let j=1;j<n;j++){
      const t=j/n,s=1-t
      path.push(a.slice(0,5).map((p,k)=>{
        const u=(b[k]-prev[k])*lo
        const v=(next[k]-a[k])*hi
        return s*s*(1+2*t)*p+t*t*(1+2*s)*b[k]+s*t*(s*u-t*v)
      }))
    }
  }
  path.push(stations.at(-1))
  return path
}

export function cut(b,body,frame,item){
  // The cheekbones set nominal frame size. Follow the nasal bridge and the
  // two ears separately on asymmetric faces, with no baked mesh positions.
  const anchor=v=>new Vector3().fromArray(frame.positions,3*v)
  const {left,right,noseBridge}=body.landmarks
  const center=anchor(left.eyeOuter).lerp(anchor(right.eyeOuter),.5)
  const mm=anchor(left.cheekbone).distanceTo(anchor(right.cheekbone))/133
  const basis=headFrame(frame.positions,body.landmarks)
  basis.scale(new Vector3().setScalar(mm/new Vector3().setFromMatrixColumn(basis,0).length()))
  const inv=basis.clone().invert()
  const local=v=>anchor(v).sub(center).applyMatrix4(inv)
  const {scale,height,offset}=item.regions.whole.fit
  const size=1+.14*Math.tanh((scale-100)/14)
  const rise=1.52+(height-50)*.16
  // Moving down the bridge carries the eyewire forward with the nose.
  const depth=local(noseBridge).z+offset+3.07-Math.min(0,rise)*.78
  const padReach=6.62+offset-4+Math.max(0,rise)*.28
  let mid
  for(const side of [1,-1]){
    // Small differences in the hinge pitch follow the individual ear.
    const marks=side===1?left:right
    const ear=local(marks.earTop),root=local(marks.hinge)
    const wingDrop=.31*side+.035*(ear.y-10)
    const onRim=(x,y,z)=>[size*.973*x,rise+size*(y-wingDrop*(x/75)**2),
      depth+size*(.227*y-.00118*x*x)+z]
    function vertex(region,[x,y,z],occlusion=0){
      const p=new Vector3(x*side,y,z).applyMatrix4(basis).add(center)
      const id=b.vertex(region,p,(region==='temples'?z:x)*.001,y*.001)
      if(b.occlusion)b.occlusion[id]=occlusion
      return id
    }
    function strip(a,c,count=a.length){
      for(let i=0;i<count;i++){
        const j=(i+1)%a.length
        if(side===1)b.quad(a[i],a[j],c[j],c[i])
        else b.quad(a[i],c[i],c[j],a[j])
      }
    }

    // Leave the inner ends open for the one-piece bridge below. Thicken
    // the return at the inner corner into the integral saddle nose pads.
    const loops=rim.map(([u,z])=>profile.map(([x,y,x1,y1],k)=>{
      const a=x+(x1-x)*u,h=y+(y1-y)*u
      const boss=.50*bell((a-70)/6)*bell((h-3)/7)
      const pad=bell((a-8.2)/3.8)*bell((h+7.7)/7.4)*u*(2-u)
      const seam=k>bridge&&z>0?Math.max(0,1.53-z)*Math.min(1,u*1.9):0
      const d=z*(1+boss)+seam-Math.max(0,-z/1.64)*padReach*pad
      const shade=Math.max(0,Math.min(.41,(size*wall[k]-2.18)*.15))
      return vertex('whole',onRim(a,h,d),shade)
    }))
    loops.forEach((row,i)=>strip(row,loops[(i+1)%rim.length],i===9?bridge:row.length))

    // Span the opening with a continuous low arch, including both bevels.
    // Reuse the centre contour so neither a mirrored ridge nor a slit forms.
    const path=row=>[...row.slice(bridge),row[0]]
    const lip=path(loops[9]),back=path(loops[10])
    let section=[...lip,...back.reverse()]
    // An even number of bevel samples fits the open border exactly.
    for(let i=1;i<=5;i++){
      const t=i/5
      const next=i===5&&mid?mid:section.map((_,k)=>{
        const j=k<lip.length?k:section.length-k-1
        const [,,ex,ey]=profile[(bridge+j)%profile.length]
        const h=[-6.88,-6.49,-4.78,-1.95,-.23,.5][j]
        const arc=1-(1-t)**2
        const v=ey+(h-ey)*arc
        const front=k<lip.length
        const d=front?[.9,1.53,1.66,1.66,1.53,.9][j]:-1.05-[0,.39,.75,.75,.39,0][j]*arc
        return vertex('whole',onRim(ex*(1-t),v,d),.41)
      })
      strip(section,next)
      section=next
    }
    mid=section

    // A shallow crown gives reflected light some travel. Seat the edge
    // 0.1–0.2 mm inside the glazing channel to cover sub-pixel fit changes.
    let prev
    const apex=vertex('lenses',onRim(37,-11,1.55))
    // Concentrate the last three rings in the polished bevel. The
    // contact shadow at the seat also marks the end of the lens coating.
    for(const t of [.14,.28,.42,.56,.70,.84,.947,.968,.986,1.006]){
      const edge=Math.max(0,(t-.947)/.059)
      const sag=1.55*(1-t*t)-.45*edge*edge*(3-2*edge)
      const row=profile.map(([x,y])=>vertex('lenses',onRim(37+t*(x-37),-11+t*(y+11),sag),.105*edge))
      if(prev)strip(prev,row)
      else for(let k=0;k<row.length;k++){
        const j=(k+1)%row.length
        if(side===1)b.tri(apex,row[j],row[k])
        else b.tri(apex,row[k],row[j])
      }
      prev=row
    }

    // Sweep rounded sections down the arms, then turn down behind each ear.
    function solid(region,stations,section,point){
      const rows=stations.map(row=>section.map(([u,v])=>vertex(region,point(row,u,v))))
      for(let i=1;i<rows.length;i++)strip(rows[i-1],rows[i])
      for(let i=1;i<section.length-1;i++){
        const a=rows[0],c=rows.at(-1)
        if(side===1){
          b.tri(a[0],a[i+1],a[i])
          b.tri(c[0],c[i],c[i+1])
        }else{
          b.tri(a[0],a[i],a[i+1])
          b.tri(c[0],c[i+1],c[i])
        }
      }
    }
    const [x,y,z]=onRim(71.25,3.5,0)
    const end=root.x*side+2.36,top=ear.y+2.63
    // A narrower front still has to clear the temples on the same head.
    const spread=Math.max(x,69.25)
    const temple=stations=>solid('temples',stations,square,([a,h,c,r,s],u,v)=>[a+r*u,h+s*v,c])
    temple([[x-.24,y,z,2.45,3.74],[x+.25,y,z-3,2.32,3.74],
      [x+.5,y,z-5.8,2.15,3.62],[x+.58,y,z-6.3,2.08,3.4],[x+.6,y,z-6.45,1.84,3.12]])
    // The optional last field on a station sets the next interval count.
    temple(bow([[x+.61,y,z-7.17,1.84,3.14],[x+.62,y,z-7.33,2.06,3.4],
      [x+.7,y,z-7.64,2.16,3.6],[x+.85,y,z-10,2.11,3.61,2],[x+.98+.26*(spread-x),y+.15,z-17,1.96,3.35,6],
      [spread*.85+end*.15,y*.85+top*.15,z*.65+ear.z*.35,1.61,2.82,6],
      [spread*.69+end*.31,y*.64+top*.36,z*.43+ear.z*.57,1.48,2.46,4],
      [spread*.45+end*.55,y*.47+top*.53,z*.30+ear.z*.70,1.46,2.31,4],
      [end-1,top-1.28,root.z+3,1.48,2.26,3],[end,top-.2,ear.z+9,1.54,2.38,2],
      [end-.4,top,ear.z+5,1.6,2.46],[end-.7,top-.25,ear.z+2,1.63,2.54],[end-1,top-.92,ear.z,1.65,2.55],
      [end-1.38,top-2.24,ear.z-2.6,1.72,2.82],[end-2,top-5,ear.z-6,1.79,3,2],[end-4,top-11,ear.z-11,1.9,3.7,3],
      [end-6,top-20,ear.z-16,2,4,2],[end-7.7,top-26,ear.z-20,2.08,3.81],
      [end-8,top-28,ear.z-22,1.9,3.1],[end-8.2,top-28.6,ear.z-23.4,1.2,2.25],
      [end-8.3,top-28.8,ear.z-24,.54,1.1],[end-8.3,top-28.8,ear.z-24.2,.22,.4]]))

    // One domed stud on each wing, with a separate hinge knuckle and pin.
    solid('hardware',[[.15,3.52],[.5,3.47],[.93,3.28],[1.29,2.99],[1.49,2.65],[1.56,2.34],[1.56,1.4]],
      circle,([r,h],u,v)=>onRim(69.64+r*u,2.93+r*v,h))
    solid('hardware',[[.64,3.73],[.84,3.58],[.84,3.32],[1.32,3.32],[1.55,3.16],
      [1.55,1.3],[1.42,1.15],[1.55,1.02],[1.55,-1.02],[1.42,-1.15],[1.55,-1.3],
      [1.55,-3.16],[1.32,-3.32],[.84,-3.32],[.84,-3.58],[.64,-3.73]],
      circle,([r,h],u,v)=>[x+.46+r*u,y+h,z-6.8-r*v])
  }
}

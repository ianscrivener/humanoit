import {animeKeyGLSL,animeLightingGLSL,animeUniforms,updateAnimeUniforms} from '../studio/anime-lighting.js'
import * as T from 'three'
import {createAnimeSurface} from './anime-surface.js'
import {headEnvelope,headEnvelopeGLSL} from './anime-outline.js'
import {createAnimeEyes} from './anime-eyes.js'
import {createAnimeMouth} from './anime-mouth.js'
import {eyeChannels} from './eye-motion.js'
import {extent} from '../math/mesh.js'
import {animeNeck} from './anime-neck.js'

// Use the same raw sliders for a static expression, eye preview and a
// sampled frame. The eye rig uses screen right, Creator uses subject right.
export function animeChannels(names,raw){
  const get=name=>raw[names.indexOf(name)]??0
  const pair=name=>(get(name+'L')+get(name+'R'))*.5
  const brow=side=>Math.max(get('browRaiseIn'+side),get('browRaiseOuter'+side))
  const lid=side=>Math.min(1,get('eyeBlink'+side)+get('eyeSquintInner'+side)*.45)
  return {blinkLeft:lid('L'),blinkRight:lid('R'),browLeft:brow('L'),browRight:brow('R'),
    lookX:pair('eyeLookLeft')-pair('eyeLookRight'),lookY:pair('eyeLookUp')-pair('eyeLookDown'),
    smile:pair('mouthCornerPull'),jawOpen:get('jawOpen'),
    pucker:Math.max(pair('mouthLipsPurseU'),pair('mouthFunnelU'))}
}

export function createAnimeRig(){
  const group=new T.Group()
  group.name='Anime face rig'
  const skin=new T.ShaderMaterial({
    uniforms:{...animeUniforms(),skin:{value:new T.Color('#e7bbaa')},jawOpen:{value:0},
      neckAxis:{value:new T.Vector3(0,1,0)},neckCenter:{value:new T.Vector3()},neckFade:{value:new T.Vector4()}},
    vertexShader:`
      ${animeKeyGLSL}
      varying vec3 local,viewNormal,fold,axis,sight,toEye,headLight,headFill;
      varying float neckAmount;
      attribute vec3 ear;
      attribute float neck;
      varying vec4 headClip;
      void main(){
        local=position;
        vec3 key=animeKey();
        headLight=normalize((vec4(key,0.)*modelMatrix).xyz);
        headFill=normalize((vec4(key*vec3(-1.,1.,-1.),0.)*modelMatrix).xyz);
        neckAmount=neck;
        axis=normalize(vec3(modelViewMatrix[0][2],modelViewMatrix[1][2],modelViewMatrix[2][2]));
        fold=ear;
        viewNormal=normalMatrix*normal;
        vec4 view=modelViewMatrix*vec4(position,1.);
        toEye=-view.xyz;
        sight=projectionMatrix[2][3]==0.?vec3(0.,0.,1.):-view.xyz;
        gl_Position=projectionMatrix*view;
        headClip=gl_Position;
      }`,
    fragmentShader:`
      ${animeLightingGLSL}
      ${headEnvelopeGLSL}
      uniform vec3 skin,neckAxis,neckCenter;
      uniform float jawOpen;
      uniform vec4 neckFade;
      varying vec3 local,viewNormal,fold,axis,sight,toEye,headLight,headFill;
      varying float neckAmount;
      void main(){
        vec3 n=normalize(viewNormal);
        // The broad planes of the skull receive the light. The small
        // eye socket and lip normals never get a vote on a face shadow.
        float front=smoothstep(-.22,.31,local.z);
        float base=local.y+.445*front-.01;
        float feather=.016+.109*animeSoftness;
        // Turn the cheek up into the ear. Move its light boundary with
        // the same hinge as the surface and roll it with the studio key.
        float z=local.z;
        float floorY=.21-z*(1.8-z*(7.2-12.*z));
        floorY-=.09*jawOpen*(1.-smoothstep(.09,.24,floorY))*smoothstep(.102,.294,z);
        floorY+=.043*(headLight.y-.7)-.12*local.x*headLight.x;
        float cheekZone=smoothstep(.065,.145,abs(local.x))*smoothstep(-.045,.015,z)*
          (1.-smoothstep(.211,.282,z))*(1.-smoothstep(.195,.292,local.y));
        float band=max(.006+.025*animeSoftness,.5*fwidth(local.y-floorY));
        float chin=smoothstep(-band,band,local.y-floorY);
        float soft=mix(smoothstep(.374-feather,.374+feather,base),chin,cheekZone);
        vec3 plane=normalize((local-vec3(0.,.48,0.))*vec3(1.29,1.,1.));
        float key=.86+.14*smoothstep(-.34,.8,dot(plane,headLight));
        // Two mirrored, head-local shadow boundaries describe the
        // forehead, cheek and bridge. Azimuth moves the terminator
        // sideways. Elevation independently controls the jaw accent.
        float lateral=-clamp(18.*headLight.x,-1.,1.)*local.x;
        float horizontal=length(headLight.xz);
        float yaw=acos(clamp(headLight.z/max(.00001,horizontal),-1.,1.));
        float bridge=.046*exp(-pow(abs(local.y-.305)*15.,2.));
        float temple=.064*exp(-pow(abs(local.y-.47)*9.,2.));
        float distanceToShadow=lateral+.295*yaw-.49+temple-bridge;
        float side=smoothstep(-feather,feather,distanceToShadow);
        // Carry a sidelight around the temple instead of fading a
        // detached patch to zero at the edge of the facial plane.
        float cap=1.-smoothstep(-.18,.14,dot(plane,headLight));
        float portrait=smoothstep(-.06,.26,local.z)*(1.-smoothstep(.54,.79,local.y));
        float power=smoothstep(.004,.22,horizontal)*smoothstep(.27,.79,yaw);
        float face=mix(cap,side,portrait)*power*smoothstep(-.28,-.06,local.z);
        float jaw=(1.-smoothstep(.0,.086,local.y))*smoothstep(-.38,.18,local.z);
        float accent=.19*jaw*smoothstep(-.16,.89,headLight.y);
        float k=soft*key*(1.-min(.83,animeFaceLight*(1.14*face+2.*accent)));
        // Fade out the painted boundary at the temples. The rear skull
        // catches the studio key and counterlight on a smooth ellipsoid.
        vec3 dome=normalize((local-vec3(0.,.607,-.012))*vec3(1.48,1.,1.18));
        float sky=dot(dome,headLight);
        float bounce=dot(dome,headFill);
        float diff=sky-bounce;
        float lift=.5*(sky+bounce+sqrt(diff*diff+.182))+
          dome.x*(.08*dome.x+.67*headLight.x);
        float blur=.048+.158*animeSoftness;
        float broad=smoothstep(-.17,.96,lift);
        float spot=smoothstep(.21-blur,.21+blur,lift);
        float curved=mix(broad,spot,.54+.32*animeBands);
        float nape=(1.-smoothstep(.17,.29,local.y))*(1.-smoothstep(.05,.32,abs(local.x)));
        float rearKey=curved*(.92+.08*smoothstep(.3,.92,lift))*(1.-.17*nape);
        k=mix(rearKey,k,smoothstep(-.262,-.066,local.z));
        vec3 shadowTone=mix(vec3(.95,1.045,1.06),vec3(1.01,.725,.664),animeWarmth);
        vec3 day=vec3(1.175,1.546,1.586);
        vec3 color=skin*mix(day,shadowTone,min(1.4,2.*animeShadow*(1.-k)));
        vec2 cheek=(vec2(abs(local.x),local.y)-vec2(.219,.296))*vec2(9.,16.);
        color=mix(color,vec3(1.,.32,.26),.20*exp(-dot(cheek,cheek))*front);
        bool earSurface=dot(fold,fold)>.5;
        // Use the exterior of each projected shell, never a grazing
        // normal on an interior landmark. The ears have their own rim.
        float ink=headOutline(2.*animeInk,earSurface?.022:.0075);
        if(earSurface){
          // A curved inner fold runs from the root to the concha.
          vec2 p=fold.xy;
          float d=length((p-vec2(-.111,.13))*vec2(1.18,1.));
          float hollow=1.-smoothstep(.282,.897,d);
          float lip=(1.-smoothstep(.014,.1,abs(d-.67)))*smoothstep(-.46,.08,p.y);
          float inner=(1.-smoothstep(.017,.088,abs(d-.51)))*smoothstep(.22,.48,p.y);
          // The outer bowl and the projecting tragus meet below
          // the opening. Scale their strokes by the local slope.
          float ridge=p.x-.306+.112*cos(12.*(p.y-.081));
          float line=(1.-smoothstep(.025,.115,abs(ridge)))*(1.-smoothstep(.29,.47,abs(p.y-.01)));
          float rim=p.x+.57-4.3*p.y*p.y;
          float curve=abs(rim)*inversesqrt(1.+74.*p.y*p.y);
          float foldInk=(1.-smoothstep(.012,.065,curve))*(1.-smoothstep(.19,.36,p.x));
          float bowl=smoothstep(-.2,.27,ridge)*(1.-smoothstep(.28,.63,d));
          float outer=smoothstep(-.08,.36,fold.z);
          vec3 baseTone=mix(vec3(1.03,1.,1.07),vec3(1.17,1.35,1.40),smoothstep(-.85,-.14,fold.z));
          // Carry the head tone into the root. Restrict warm reflected
          // light and painted line work to the thin outer fold.
          vec3 earTone=skin*mix(baseTone,vec3(.868,.711,.68),outer*hollow);
          float rimLight=smoothstep(.54,.93,d)*(1.-smoothstep(.43,.88,p.x));
          color=mix(color,earTone,.37+.46*outer);
          color+=skin*vec3(.13,.019,.006)*animeWarmth*rimLight;
          float pigment=max(lip*.638+inner*.4,max(line*.55,foldInk*.33)+bowl*.13);
          color*=1.-outer*min(.92,2.*animeDetailInk*pigment);
          ink*=1.-smoothstep(.69,.94,p.x);
        }
        if(neckAmount>-.5){
          // The collar flares into the shoulders. A grazing normal on
          // this slope can draw a second edge inside the neck. Only
          // admit ink near the two flanks of the rotating neck axis.
          vec3 p=local-neckCenter;
          vec3 radius=p-neckAxis*dot(p,neckAxis);
          vec3 turn=axis-neckAxis*dot(axis,neckAxis);
          float inward=abs(dot(radius,turn))/max(.0001,length(radius)*length(turn));
          float flank=1.-smoothstep(.21,.51,inward);
          float rearJoin=smoothstep(.56,.93,neckAmount)*smoothstep(.19,.82,-axis.z);
          ink=animeOutline(n,normalize(sight),toEye)*flank*(1.-rearJoin);
          // Light the collar once and place the line after blending.
          vec3 lower=animeThroat(skin,dot(n,mat3(viewMatrix)*animeKey()),.115);
          // Use the moving neck cylinder for the broad shadow. The
          // stepped edge of the source cut must not draw a forked line.
          vec3 outward=radius/max(.0001,length(radius));
          float keySide=dot(outward,headLight);
          float fillSide=dot(outward,headFill);
          float level=dot(neckAxis,headLight);
          float anterior=smoothstep(-.2,.99,outward.z);
          float arch=smoothstep(.58,1.,-outward.z);
          // Roll the jaw shadow around the throat. Leave the nape
          // exposed to the counterlight below the base of the skull.
          float reach=.586+.12*arch-.506*anterior+.087*(.7-level)+.033*fillSide;
          float tilt=outward.x*headLight.x;
          reach+=.08*arch*tilt;
          float edge=.072+.156*animeSoftness+.13*arch;
          float under=smoothstep(reach-edge,reach+edge,mix(neckAmount,.25+2.18*dot(p,neckAxis),.75*anterior));
          float indirect=mix(keySide,.2+.8*fillSide,(1.-anterior)*(1.-under));
          float contact=.11+under*(.58+.61*anterior)*smoothstep(-.45,.85,level);
          contact+=.17*arch*smoothstep(.08,.6,neckAmount)*(1.-under)*smoothstep(.03,.98,level);
          contact*=1.-.56*anterior;
          contact+=.035*smoothstep(-.3,.35,tilt)*arch;
          vec3 throat=animeThroat(skin,indirect,contact);
          float collar=neckAmount<.25?smoothstep(0.,1.,dot(neckFade,vec4(local,1.))):1.;
          vec3 shaded=animeChinShade(mix(lower,throat,collar),skin,local,headLight,jawOpen);
          color=mix(shaded,color,smoothstep(.66,1.,neckAmount));
        }
        color=mix(color,vec3(.13,.047,.039),ink*smoothstep(0.,.18,animeInk));
        gl_FragColor=vec4(color,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
  const surface=createAnimeSurface(skin)
  // Missing vertex attributes use context-wide WebGL constants. A cloth
  // draw can replace those values even when a cached head VAO is reused.
  // Bind the classifier to the mesh so a garment cannot turn a face into
  // a neck or erase ear folds on the following frame.
  for(const {geometry} of surface.group.children){
    const n=geometry.attributes.position.count
    if(!geometry.attributes.neck)geometry.setAttribute('neck',new T.Int8BufferAttribute(new Int8Array(n).fill(-1),1))
    if(!geometry.attributes.ear)geometry.setAttribute('ear',new T.Int8BufferAttribute(n*3,3))
  }
  // Snapshot the closed shell indices before fitting the neck socket.
  // The three draws share the skin shader, but each needs a distinct
  // projection, even for two ears that share one mirrored geometry.
  const profiles=surface.group.children.map(shell=>{
    const profile=headEnvelope(shell.geometry)
    Object.assign(skin.uniforms,profile.uniforms)
    shell.onBeforeRender=(_,scene,camera)=>{
      profile.update(shell,camera)
      Object.assign(skin.uniforms,profile.uniforms)
      skin.uniformsNeedUpdate=true
    }
    return profile
  })
  const eyes=createAnimeEyes(surface.depth),mouth=createAnimeMouth(surface.depth)
  group.add(surface.group,eyes.group,mouth.group)
  let key,style={}
  function update(channels,color,appearance){
    if(appearance)style=appearance
    if(color)skin.uniforms.skin.value.set(color)
    const next=JSON.stringify([channels,style])
    if(key===next)return
    skin.uniforms.jawOpen.value=T.MathUtils.clamp(channels.jawOpen??0,0,1)
    surface.update(channels);eyes.update(channels,style);mouth.update(channels)
    key=next
  }
  function dispose(){
    for(const profile of profiles)profile.dispose()
    eyes.dispose();mouth.dispose();surface.dispose();skin.dispose();group.removeFromParent()
  }
  // A turntable, comparison or reference camera can draw the same pose
  // several times. Derive the body-to-portrait projection for each draw.
  function projectChin(uniforms,camera){
    uniforms.animeHead.value=group.visible
    if(!group.visible)return
    uniforms.animeViewToHead.value.copy(group.matrixWorld).invert().multiply(camera.matrixWorld)
    uniforms.animeJawOpen.value=skin.uniforms.jawOpen.value
  }
  update({})
  const bridge=eyes.level+.02
  return {group,head:surface.head,update,dispose,projectChin,shading:look=>updateAnimeUniforms(skin.uniforms,look),
    eyeSeat:new T.Vector3(0,bridge,surface.depth(0,bridge))}
}

export function animeAttachment(body){
  const rig=createAnimeRig(),id=body.jointNames.indexOf('head')
  const position=new T.Vector3(),q=new T.Quaternion()
  const neck=animeNeck(body,rig.group)
  const restMatrix=new T.Matrix4(),offset=new T.Vector3(0,-.262,.054)
  let rest,height,eyes
  function update(m,look){
    if(m.restPositions!==rest){
      rest=m.restPositions
      const y=m.restJoints[3*id+1]
      height=(extent(rest)[1]-y)/.738
      restMatrix.makeScale(height,height,height).setPosition(position.fromArray(m.restJoints,3*id).addScaledVector(offset,height))
    }
    position.fromArray(m.joints,3*id)
    q.fromArray(m.restRotations,4*id).normalize().invert()
    rig.group.quaternion.fromArray(m.rotations,4*id).normalize().multiply(q)
    rig.group.scale.setScalar(height)
    rig.group.position.copy(offset).multiplyScalar(height).applyQuaternion(rig.group.quaternion).add(position)
    eyes=null
    const {browDensity,browColor,browLength,creatorLashes}=look
    rig.update(animeChannels(body.head.rawControls,m.head.raw),look.skin,
      {browDensity,browColor,browLength,creatorLashes,lashStyle:m.head.lashStyle})
    rig.shading(look)
    neck.prepare(m)
  }
  function gaze(m,sample){
    const names=body.head.rawControls
    eyes??=eyeChannels(names,m.head.raw)
    const raw=sample?eyes(sample):m.head.raw
    rig.update(animeChannels(names,raw))
    return raw
  }
  function surface(m){
    neck.update(m)
    return {positions:m.positions,normals:m.normals,triangles:neck.triangles}
  }
  return {...rig,restMatrix,gaze,surface,update,removed:neck.removed,triangles:neck.triangles,
    dispose(){neck.dispose();rig.dispose()}}
}

import {oralAperture,apertureGLSL} from './oral-aperture.js'
import * as T from 'three'
import {crownShadows} from './crown-shadows.js'
import {dentalColors} from '../head/dental-color.js'
import {normals} from '../math/mesh.js'
import {restDentition} from '../head/dental-envelope.js'
import {tongueFit} from '../head/tongue-fit.js'
import {posedJaws} from '../head/dental-frame.js'
import {materialSlot} from '../studio/material-slots.js'
import {dentalDefaults,oralDefaults} from './head-properties.js'

// The face rig animates the tongue and throat independently of the arches.
// Keep only their UV islands, never the crowns or gingiva from the DNA.
function oralCavity({toothUV,teeth}){
  const ids=[],index=[],map=new Map()
  for(let i=0;i<teeth.length;i+=3){
    const tri=teeth.subarray(i,i+3)
    if(tri.some(v=>toothUV[v*2+1]>=.6))continue
    for(const v of tri){
      if(!map.has(v)){map.set(v,ids.length);ids.push(v)}
      index.push(map.get(v))
    }
  }
  return {ids,index}
}

// Keep the portable vertex colors free of lighting. Restrict the studio
// lamps to the moving lip aperture in the viewport only.
function oralMaterial(mirrorVertex){
  const aperture=oralAperture(mirrorVertex)
  const mat=new T.MeshPhysicalMaterial({name:'Enamel and gums',vertexColors:true,side:T.DoubleSide,roughness:.28,ior:1.48})
  const centre=new T.Vector3(),opening=new T.Vector2()
  const shadow=crownShadows(),wear={value:0},finish=new T.Vector3()
  mat.onBeforeCompile=p=>{
    p.uniforms.oralRim={value:aperture.rim}
    p.uniforms.oralSpan=aperture.span
    p.uniforms.lipCentre={value:centre}
    p.uniforms.toothWear=wear
    p.uniforms.oralFinish={value:finish}
    p.uniforms.opening={value:opening}
    p.vertexShader='attribute vec4 tissue; attribute vec3 restPoint; varying vec4 bio; varying vec3 coord; uniform vec3 lipCentre; varying vec3 localMouth;\n'+p.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\nlocalMouth=position-lipCentre; bio=tissue; coord=restPoint;')
    shadow.compile(p)
    p.fragmentShader=`
      varying float blocked;
      varying vec4 bio;
      varying vec3 coord;
      float grain(vec3 p){
        p=fract(p*vec3(.1031,.1030,.0973));
        p+=dot(p,p.yxz+33.33);
        return fract((p.x+p.y)*p.z);
      }
      float cloud(vec3 p){
        vec3 i=floor(p),f=fract(p);
        f=f*f*(3.-2.*f);
        vec3 k=vec3(0.,1.,0.);
        return mix(mix(mix(grain(i),grain(i+k.yxx),f.x),mix(grain(i+k),grain(i+k.yyx),f.x),f.y),
                   mix(mix(grain(i+k.xxy),grain(i+k.yxy),f.x),mix(grain(i+k.xyy),grain(i+1.),f.x),f.y),f.z)-.5;
      }
      uniform mat4 modelViewMatrix;
      uniform vec2 opening;
      uniform float toothWear;
      uniform vec3 oralFinish;
      varying vec3 localMouth;
      ${apertureGLSL}
      float oralLight(vec3 dir){
        vec3 l=normalize((vec4(dir,0.)*modelViewMatrix).xyz);
        float travel=max(0.,-localMouth.z)/max(.0001,l.z);
        vec2 hit=localMouth.xy+travel*l.xy;
        if(oralSpan>0.)return lipOpening(l,hit)*smoothstep(.08,.45,l.z);
        return (1.-smoothstep(.55,1.45,length(hit/opening)))*smoothstep(.03,.4,l.z);
      }
    `+p.fragmentShader
      .replace('#include <color_fragment>',`#include <color_fragment>
        float hard=1.-step(.5,bio.x);
        float tongue=step(1.5,bio.x)*(1.-smoothstep(2.,3.,bio.x));
        float wet=1.-hard;
        float striae=cloud(coord*vec3(4.2,1.16,3.3));
        float mottling=cloud(coord*1.55);
        float pits=cloud(coord*5.9);
        float film=cloud(coord*11.);
        float fleck=cloud(coord*vec3(.73,1.5,.75));
        float marble=cloud(coord*vec3(.58,.41,.57));

        float saliva=oralSpan>0.?tongue*(.5+.5*oralFinish.y):0.;
        float channel=exp(-pow(abs(coord.x+.35*fleck)*.68,2.));
        float tissueMask=step(.5,bio.x)*(1.-step(1.5,bio.x));
        float junction=1.-smoothstep(.075,1.07,bio.w);
        float fluid=tissueMask*junction;
        float collar=hard*(1.-smoothstep(.025,1.31,bio.w));
        float edge=smoothstep(.46,.93,abs(bio.z));
        // Scratches disperse the concentrated highlight on a worn edge.
        float abraded=toothWear*hard*(1.-smoothstep(.12,.86,bio.y));
        vec3 body=diffuseColor.rgb;
        if(hard>.5){
          // Dentin is visible through the warmer cervical third. The edge has
          // a cooler transparent band with a thin line of reflected light.
          float lobes=cos(8.7*bio.z+coord.x*.14+.31*fleck);
          float core=smoothstep(-.017,.213,bio.y+.014*lobes+.021*fleck)*(1.-.32*edge);
          float depth=clamp(.43+.55*core-.11*edge+.066*striae+.085*fleck,0.,1.);
          vec3 ivory=body*vec3(1.045,1.003,.969);
          ivory*=1.+vec3(.018,.03,.052)*marble;
          vec3 glaze=body*vec3(.834,.912,.987);
          vec3 layered=mix(glaze,ivory,depth);
          float band=sin(22.*bio.y+2.*bio.z*bio.z+1.4*fleck+coord.x*.32);
          float pigment=1.+.024*striae+.045*mottling+.063*fleck+.092*pits+.067*film+.011*band+.049*marble;
          float halo=exp(-pow(abs(bio.y-.029)*33.,2.));
          diffuseColor.rgb=layered*pigment*(1.+halo*.035);
          // Warm bounce at the neck follows the local gingival margin.
          diffuseColor.rgb*=mix(vec3(1.),vec3(1.016,.921,.78),collar);
          // A thin meniscus softens the junction between enamel and gum.
          float margin=max(0.,bio.w+.08*fleck+.034*pits);
          float bridge=1.-smoothstep(.04,.757,margin);
          diffuseColor.rgb=mix(diffuseColor.rgb,body*vec3(.71,.35,.29),.608*bridge);
        }else{
          float papillae=oralSpan>0.?1.-.62*tongue:1.;
          diffuseColor.rgb*=vec3(1.)+vec3(.12,.16,.21)*mottling+papillae*.23*pits+papillae*.33*film+.082*fleck;
          if(bio.x<1.5){
            float root=1.-bio.z;
            float fibres=cloud(coord*vec3(2.7,.76,1.94));
            diffuseColor.rgb*=1.+.119*fibres+.136*fleck+.102*root+.19*marble;
            // Thin wet tissue at a tooth reflects warm light back into the enamel.
            diffuseColor.rgb*=mix(vec3(1.),vec3(1.14,1.28,1.22),fluid);
            diffuseColor.rgb+=vec3(.022,.013,.009)*fluid*fluid;
          }
          float groove=exp(-pow(abs(coord.x+.35*fleck)*.98,2.));
          diffuseColor.rgb*=1.-.20*groove*tongue;
          diffuseColor.rgb*=mix(vec3(1.),vec3(1.103,1.022,.917)*(1.+papillae*.098*film+papillae*.27*pits+.136*fleck),tongue);
          diffuseColor.rgb+=vec3(.006,.003,.002)*(1.-tongue)*(1.-step(1.5,bio.x))*smoothstep(.4,.84,-bio.y);
        }
        float recess=1.-smoothstep(.003,.034,-localMouth.z);
        float aperture=length(localMouth.xy/(opening*vec2(1.11,1.65)));
        // Soft secondary shadow below the upper arch. The roll height
        // follows asymmetric smiles, and light dies off behind the teeth.
        float depthLight=1.-smoothstep(.012,.044,-localMouth.z);
        float shade=0.;
        if(oralSpan>0.){
          vec4 lip=marginAt(localMouth.x);
          float gap=max(.0,lip.x-lip.y);
          float penumbra=.002+.20*max(0.,-localMouth.z);
          float inside=smoothstep(-penumbra,penumbra,min(lip.x-localMouth.y,localMouth.y-lip.y));
          float exposure=inside*smoothstep(0.,.010,gap);
          float underArch=smoothstep(.0,.013,localMouth.y-lip.x+.012);
          shade=(1.-exposure)*.26+(.42*underArch+.25*(1.-depthLight))*tongue;
        }
        float tongueEdge=smoothstep(6.,21.,abs(coord.x));
        diffuseColor.rgb*=1.-.34*tongueEdge*tongue;
        float falloff=mix(.79,1.,depthLight)*(1.-.36*smoothstep(.53,1.13,aperture));
        float cheek=smoothstep(14.,28.,abs(coord.x));
        float behind=1.-smoothstep(-7.,11.,coord.z);
        float flankShadow=cheek*(.082+.121*behind);
        falloff*=1.-flankShadow*(hard+.48*tissueMask);
        // Indirect illumination is warmer near the gum.
        diffuseColor.rgb*=vec3(1.)-vec3(.623,.68,.693)*blocked;
        float nearGum=(.32+.68*cheek)*(collar+fluid);
        falloff*=1.-.086*nearGum;
        float incisal=1.-smoothstep(.08,.47,bio.y);
        float cervical=smoothstep(.52,.95,bio.y)*hard;
        falloff*=1.-.107*cervical;
        falloff*=1.-.036*hard*cheek;
        float openSky=smoothstep(.011,.025,opening.y);
        float cusp=incisal*hard*(1.-smoothstep(1.,18.,coord.z));
        falloff*=1.+cusp*openSky*.81;
        float lowerArch=1.-smoothstep(-1.,.5,coord.y);
        falloff*=1.-.16*cheek*(1.-lowerArch)*hard+.072*lowerArch*cheek*hard;
        falloff*=mix(1.,.94+.093*recess,hard);
        // Gently limit the contrast across a curved tooth at small apertures.
        diffuseColor.rgb*=mix(falloff,1.,.38*tongue);
        float sideWall=smoothstep(.008,.032,abs(localMouth.x));
        // Lateral crowns receive soft secondary light from the tissues.
        // The same pigments continue to tint that indirect component.
        float sideLight=smoothstep(9.,22.,abs(coord.x));
        float molar=sideLight*(1.-smoothstep(-5.,8.,coord.z));
        float thin=incisal*hard*(1.-.78*abraded);
        float softEdge=smoothstep(.51,.99,abs(bio.z))*hard;
        diffuseColor.rgb*=1.-(.054+.138*cheek)*softEdge;
        float throat=smoothstep(2.,3.,bio.x);
        diffuseColor.rgb*=mix(vec3(1.),vec3(1.33,1.6,1.74),sideWall*throat);
      `)
      .replace('#include <roughnessmap_fragment>',`
        // Gloss affects enamel. Saliva smooths exposed soft tissue and
        // collects near the gumline. Plaque scatters the tight reflection.
        float polish=mix(oralFinish.y,oralFinish.x,hard);
        float deposit=hard*oralFinish.z*smoothstep(.19,.88,bio.y+.11*edge+.10*collar);
        float roughnessFactor=clamp(roughness-.112*polish+.10*deposit+.172*abraded+.025*hard*lowerArch+mix(-.033,-.031,wet)+.056*film+.059*pits+.024*striae+.029*fluid-saliva*(.016+.047*channel),.13,.55);
      `)
      .replace('#include <normal_fragment_maps>',`
        // Physical surface gradient, anchored in the rest pose.
        float height=mix(.0059*striae+.004*mottling+.0022*pits,
          (.022+.008*tongue)*pits+.011*film+.011*mottling,wet);
        height*=1.-saliva*(.34+.21*channel);
        float meniscus=1.-smoothstep(.01,.32,bio.w);
        height+=.031*meniscus*(tissueMask+hard);
        vec3 u=dFdx(-vViewPosition)*1000.,v=dFdy(-vViewPosition)*1000.;
        vec3 a=cross(v,normal),b=cross(normal,u);
        float det=dot(u,a);
        vec3 slope=(dFdx(height)*a+dFdy(height)*b)*sign(det)/max(.0001,abs(det));
        normal=normalize(normal-slope);
      `)
      .replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
        float shine=(1.-smoothstep(2.,2.5,bio.x))*mix(.817,1.79,wet)*mix(.48,1.,recess);
        float lower=1.-smoothstep(-1.,.2,coord.y);
        shine*=(1.-.65*collar-.52*fluid)*(1.-.60*lower*hard-.75*tongue-.705*lower*tissueMask);
        shine*=1.-.63*blocked;
        shine*=1.-.785*abraded;
        shine*=(1.+polish*(.45+.18*fluid))*(1.-.51*deposit);
        shine*=1.+saliva*(1.33+1.6*channel);
        material.specularColor*=shine;
        material.specularF90*=shine;
      `)
      .replace('#include <lights_fragment_begin>',`
        vec3 soft=vec3(0.);
        vec3 filmLight=vec3(0.);
        vec3 up=normalize(mat3(modelViewMatrix)*vec3(0.,1.,0.));
        vec3 archDir=normalize(mat3(modelViewMatrix)*vec3(coord.x,2.,max(4.,coord.z)));
        `+T.ShaderChunk.lights_fragment_begin.replaceAll('RE_Direct( directLight,',`
          // Use the illuminated colour after the renderer has applied
          // attenuation and shadowing. This also lets spotlights reach teeth.
          {
            vec3 dir=directLight.direction;
            float gate=oralLight(dir);
            vec3 incoming=directLight.color*gate;
            float wrap=saturate((dot(normal,dir)+.51)/1.51);
            float scatter=.74*wrap+.26*saturate(dot(archDir,dir));
            soft+=incoming*scatter;
            vec3 reflected=reflect(-geometryViewDir,normal);
            vec3 across=normalize(cross(up,dir)+vec3(.0001));
            vec2 delta=vec2(dot(across,reflected),dot(cross(dir,across),reflected));
            vec2 pen=delta/vec2(.11,.196);
            float disk=exp(-dot(pen,pen))*smoothstep(.6,.94,dot(dir,reflected));
            filmLight+=incoming*disk;
            directLight.color=incoming;
          }
          RE_Direct( directLight,`))
      .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
        reflectedLight.indirectDiffuse*=mix(.287,.80,smoothstep(-.046,-.002,localMouth.z));
        float facing=saturate(dot(normal,geometryViewDir));
        float grazing=1.-smoothstep(.05,.86,facing);
        float diffuseWeight=mix(.245,.47,tissueMask)+.34*collar+.31*fluid+.45*thin*grazing;
        reflectedLight.directDiffuse=mix(reflectedLight.directDiffuse,soft*BRDF_Lambert(diffuseColor.rgb),diffuseWeight);
        reflectedLight.directSpecular+=filmLight*.049*shine*smoothstep(.04,.53,dot(normal,geometryViewDir));
        reflectedLight.indirectSpecular*=mix(.25,.80,recess)*(1.-.58*collar);
        vec3 scatterTint=mix(vec3(.84,.87,.91),vec3(1.12,1.19,1.13),tissueMask);
        reflectedLight.directDiffuse*=mix(vec3(1.),scatterTint,grazing*(hard*.57+fluid));
        float bounced=.40*(sideLight+.21*molar)*hard*(1.-.44*blocked);
        reflectedLight.indirectDiffuse*=1.+bounced*vec3(1.,1.01,1.06);
        reflectedLight.directDiffuse*=1.+bounced*.45*vec3(.97,1.,1.064);
        reflectedLight.indirectDiffuse*=1.+tongue*openSky*.09;
        reflectedLight.indirectDiffuse*=1.-shade*vec3(.82,.96,1.);
        reflectedLight.indirectSpecular*=1.-shade;
        reflectedLight.indirectDiffuse*=1.-.020*hard*(1.-sideLight)*(1.-lowerArch);
        // Reduce the black seam a single opaque interface would otherwise produce.
        reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(.058,.052,.045)*(fluid+collar)*recess;
        reflectedLight.indirectDiffuse+=vec3(.008,.0026,.0023)*tongue*(.43+.57*tongueEdge);
        reflectedLight.indirectDiffuse+=vec3(.0031,.00089,.00085)*throat*(.69+.22*fleck+.47*sideWall);`)
  }
  function light(a,fidelity){
    const top=12104*3,low=12071*3,left=6135*3,right=12074*3
    centre.set((a[left]+a[right])/2,(a[top+1]+a[low+1])/2,(a[top+2]+a[low+2])*.35+(a[left+2]+a[right+2])*.15)
    aperture.update(a,centre,fidelity)
    opening.set(Math.max(.004,Math.abs(a[left]-a[right])*.54),Math.max(.002,Math.abs(a[top+1]-a[low+1])*.5-.003))
  }
  return {mat,light,shadow,wear,finish}
}

// Each arch and the animated lining have disjoint triangles. Keep a
// zero-based view for each so a moving jaw never recalculates the stationary
// upper arch, including its gums and the back wall.
function movingSurfaces(g,shape){
  const positions=g.attributes.position.array,normal=g.attributes.normal.array,index=g.index.array
  let first=0
  const ranges=[...shape.arches,{start:shape.positions.length/3,end:positions.length/3}]
  return ranges.map(({start,end})=>{
    let last=first
    while(last<index.length&&index[last]<end)last+=3
    const triangles=start?index.slice(first,last):index.subarray(first,last)
    if(start)for(let i=0;i<triangles.length;i++)triangles[i]-=start
    first=last
    return {start:start*3,end:end*3,triangles,box:new T.Box3(),
      points:positions.subarray(3*start,3*end),normal:normal.subarray(3*start,3*end)}
  })
}
function moveArch(surface,rest,matrix){
  if(surface.last?.equals(matrix))return
  ;(surface.last??=new T.Matrix4()).copy(matrix)
  const {points,normal,triangles,start,end}=surface
  const m=matrix.elements,w=1/m[15]
  for(let j=start,k=0;j<end;j+=3,k+=3){
    const x=rest[j],y=rest[j+1],z=rest[j+2]
    points[k]=(m[0]*x+m[4]*y+m[8]*z+m[12])*w
    points[k+1]=(m[1]*x+m[5]*y+m[9]*z+m[13])*w
    points[k+2]=(m[2]*x+m[6]*y+m[10]*z+m[14])*w
  }
  normals(points,triangles,normal)
  surface.box.setFromArray(points)
}

// The sphere centre depends on both arches, even when one is stationary.
// Reuse their boxes, then check the exact radius against the packed buffer.
function mouthBounds(g,[upper,lower,lining]){
  const box=lining.box.setFromArray(lining.points).union(upper.box).union(lower.box)
  if(g.boundingBox)g.boundingBox.copy(box)
  const sphere=g.boundingSphere??=new T.Sphere()
  const centre=box.getCenter(sphere.center),p=g.attributes.position.array
  let max=0
  for(let i=0;i<p.length;i+=3){
    const x=p[i]-centre.x,y=p[i+1]-centre.y,z=p[i+2]-centre.z
    max=Math.max(max,x*x+y*y+z*z)
  }
  sphere.radius=Math.sqrt(max)
}

export function dentition(group,head,mirrorVertex){
  const {mat,light,shadow,wear,finish}=oralMaterial(mirrorVertex),cavity=oralCavity(head.layout)
  const mesh=new T.Mesh(new T.BufferGeometry(),mat)
  mesh.name='Teeth';mesh.receiveShadow=true;group.add(mesh)
  let appearance,shape,previous,surfaces
  const p=new T.Vector3()
  const wetness=cavity.ids.map(id=>T.MathUtils.smoothstep(head.layout.toothUV[2*id+1],.368,.42))
  function restPoints(g,current){
    shadow.fit(g,shape)
    wear.value=current.dentition?.wear??0
    g.userData.dental={arches:shape.arches,cavity:cavity.ids,wear:wear.value}
    const a=g.attributes.restPoint
    const set=(i,v,j)=>a.setXYZ(i,1000*v[j],1000*v[j+1]-1536,1000*v[j+2]-92)
    for(let j=0;j<shape.positions.length;j+=3)set(j/3,shape.positions,j)
    for(const [i,id] of cavity.ids.entries())set(i+shape.positions.length/3,current.layout.teethBase,id*3)
    a.needsUpdate=true
  }
  function rebuild(current,next){
    const g=mesh.geometry
    shape=next
    if(g.index){
      for(const part of surfaces)part.last=null
      g.attributes.tissue.array.set(shape.tissue);g.attributes.tissue.needsUpdate=true
      restPoints(g,current)
      return
    }
    const offset=shape.positions.length/3,n=offset+cavity.ids.length
    const positions=new T.BufferAttribute(new Float32Array(n*3),3).setUsage(T.DynamicDrawUsage)
    g.setAttribute('position',positions)
    g.setAttribute('normal',new T.BufferAttribute(new Float32Array(n*3),3).setUsage(T.DynamicDrawUsage))
    const colors=new T.BufferAttribute(new Float32Array(n*3),3)
    g.setAttribute('color',colors)
    const bio=new T.BufferAttribute(new Float32Array(n*4),4)
    bio.array.set(shape.tissue)
    g.setAttribute('tissue',bio)
    g.setAttribute('restPoint',new T.BufferAttribute(new Float32Array(n*3),3))
    restPoints(g,current)
    for(let i=0;i<wetness.length;i++)bio.setXYZW(offset+i,3-wetness[i],0,0,0)
    g.setIndex([...shape.indices,...cavity.index.map(i=>offset+i)])
    surfaces=movingSurfaces(g,shape)
  }
  return {
    update(current,look={}){
      if(!current)return
      const next=restDentition(current)
      const fidelity=look.faceFidelity===true
      const slot=materialSlot(look,'Teeth'),style=JSON.stringify([look.creatorDental,slot,fidelity])
      const g=mesh.geometry
      if(next!==shape){rebuild(current,next);previous=appearance=undefined}
      if(style!==appearance){
        const strength=slot?.strength??0
        mat.roughness=T.MathUtils.lerp(.27,slot?.roughness??.27,strength)
        mat.specularIntensity=T.MathUtils.lerp(.42,slot?.specular??.42,strength)
        const s={...dentalDefaults,...look.creatorDental}
        const {EnamelGloss,OralWetness,TongueColor}=fidelity?{...oralDefaults,...s}:oralDefaults
        finish.set(2*EnamelGloss-1,2*OralWetness-1,fidelity?s.PlaqueAmount??0:0)
        if(fidelity)g.userData.dental.finish=finish.toArray()
        else delete g.userData.dental.finish
        const {color}=g.attributes
        dentalColors(shape,color,s,slot,fidelity)
        // Reconstruct from the original UV mask every time so that changing
        // the dye never accumulates and never colours the pharyngeal wall.
        const offset=shape.positions.length/3
        for(let i=0;i<wetness.length;i++){
          const wet=wetness[i]
          color.setXYZ(offset+i,.044+(.270*TongueColor[0]-.044)*wet,
            .004+(.071*TongueColor[1]-.004)*wet,.005+(.068*TongueColor[2]-.005)*wet)
        }
        appearance=style
      }
      light(current.anchor,fidelity)
      if(previous===current.teeth)return
      previous=current.teeth
      const dst=g.attributes.position.array
      const jaws=posedJaws(current,current.teeth,shape)
      shadow.pose(jaws)
      for(let i=0;i<jaws.length;i++)moveArch(surfaces[i],shape.positions,jaws[i])
      let k=shape.positions.length
      const fit=tongueFit(current,current.teeth,jaws,shape)
      for(const id of cavity.ids){
        fit(p,id).toArray(dst,k)
        k+=3
      }
      g.attributes.position.needsUpdate=true
      const lining=surfaces[2]
      normals(lining.points,lining.triangles,lining.normal)
      g.attributes.normal.needsUpdate=true
      mouthBounds(g,surfaces)
    },
    dispose(){mesh.removeFromParent();mesh.geometry.dispose();mat.dispose()}
  }
}

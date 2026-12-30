import {groomSites} from './groom-regions.js'
import * as T from 'three'
import {patchNormals} from '../math/mesh.js'
import {sat,smooth,lerp,random} from './surface.js'
import {browSection} from './brows.js'
import {fidelitySettings} from './fidelity-settings.js'
import {applyGroomDye,createGroomSampler} from './face-groom.js'
import {samplePhoto} from './photo-field.js'
import {strandLengths} from './strand-lengths.js'
import {ribbonGeometry} from './fiber-ribbon.js'
import {follicleMesh,tintFollicle,poseFollicle,showFollicles} from './fiber-contact.js'
import {gpuBrowPose} from './brow-pose.js'
import {fiberState,fiberColor,lightFibers,updateFiberFrame} from './fiber-light.js'

const guides=640,neighbors=4,segments=8,stations=segments+1
const {sin,cos,PI,abs}=Math

function interpolate(dst,src,{j,k,l,u,v}){
  const w=1-u-v
  return dst.set(src[j]*w+src[k]*u+src[l]*v,
    src[j+1]*w+src[k+1]*u+src[l+1]*v,src[j+2]*w+src[k+2]*u+src[l+2]*v)
}

// Stratify along the arch and across its width. Nearby hairs share a
// direction and parting, but their roots are individually bound and ranked.
// Reserve half the candidates for local density paint and photo matching.
export function browFollicles(style,anchor,probe,paint={}){
  const candidates=[],p=new T.Vector3()
  for(const side of [-1,1]){
    const a=style.sides[+(side>0)]
    const rand=random(side<0?76318:14304),noise=()=>rand()-.5
    const clump=.32+.68*a.tuft
    for(let i=0;i<guides;i++){
      const center=.004+.95*(i+rand())/guides
      const band=2*((i*.618034+rand()*.23)%1)-1
      const phase=PI*2*(center*17+.18*sin(26*center+side))
      const part=sin(phase)
      const wave=sin(52*center+side)+.55*sin(88*center+band)
      const inner=smooth(.24,.02,center),outer=smooth(.57,.99,center)
      const row=band-.22*(1+band)*inner*(1-.7*a.spread)+.11*wave
      const tilt=noise(),reach=noise()
      // A second, finer sweep threads between the main locks. These
      // guide phases cross the primary partings at irregular intervals.
      const secondary=sin(74*center+2.1*row+side+.7*wave)
      // Some guides grow in close pairs. Give the shorter companion its
      // own root (and its own density test), separated by a few diameters.
      const pair=abs(tilt)<.14+.13*clump
      let firstT,firstY
      for(let f=0;f<neighbors;f++){
        const id=((side>0?guides:0)+i)*neighbors+f
        const group=f===neighbors-1?0:clump
        const twin=pair&&f===1
        const t=twin?firstT+.006*noise():center+noise()*.036*(1-.56*group)-.008*group*part
        const y=twin?firstY+.067*Math.sign(reach)+noise()*.04:row+noise()*(.51+.31*style.soft+.24*inner)*(1-.46*group)
        if(f===0){firstT=t;firstY=y}
        const rank=(f+rand())/neighbors
        if(t<0||t>=1||abs(y)>1.3)continue
        const section=browSection(t,side,style)
        const binding=probe(.001*side*section.x,1.6+.001*(section.y+section.radius*y))
        if(!binding)continue
        const root={...binding,id}
        const position=interpolate(p,anchor,root).toArray()
        if(paint.guides)paint.candidate(position,id)
        const edge=smooth(.72,1.28,abs(y))
        const gap=smooth(.25,1,-cos(phase))*Math.max(0,group)*(.56+.27*inner)
        const coverage=(1-.78*edge)*(1-.59*outer)*(.35+.65*smooth(0,.12,t))*(1-gap)
        candidates.push({root,position,t,y,a,side,section,group,row,part,wave,tilt,reach,inner,outer,edge,rank,coverage,
          twin,secondary:f%2?secondary:0,paired:pair&&f<2})
      }
    }
  }
  return candidates
}

// The upper row combs down over a rising lower row. Each guide family has
// a different parting and height, so they can cross without lying in one
// plane. The shorter companion of a pair fills the space below its leader.
function shape(style,look,c,edit){
  const {a,t,y,side,section,inner,outer,group,tilt,reach,edge}=c
  // No root moves when changing the variation seed or editing a neighbor.
  const hash=Math.imul(c.root.id+1,0x9e3779b9)^Math.imul(look.fiberSeed,0x85ebca6b)
  const r=random(hash^(hash>>>16)),noise=()=>r()-.5
  // Inferred locks share a phase for loft and sweep. Individual root
  // variation remains independent even when the photo groups hairs together.
  const {photo}=c.root
  const wave=photo?lerp(c.wave,sin(photo.lock*2.4),photo.confidence):c.wave
  const variation=look.browVariation*.01
  const scatter=variation/(.72+1.12*variation)*(c.paired ? .38 : 1)
  const stray=r()<.034+(.11+.19*inner+.19*edge)*scatter
  const span=style.span+a.end-a.start
  const ahead=browSection(t+5/span,side,style)
  const slope=Math.atan2(ahead.y-section.y,5)
  const brush=a.brush*smooth(.63,.04,t)
  const row=lerp(y,c.row,sat(group))
  const counter=smooth(.08,.56,row-.13*wave+.31*tilt)*(1-inner)
  const aim=.19*group*wave+.12*outer*a.fan*y
  const across=Math.atan2((aim-y)*section.radius,10)
  const sweep=slope+across*(1-.51*outer)+(.10-.14*counter)*(1-.7*outer)
  // Upright at the nose, then ease into the local arch. Shift the turn
  // between locks to break the hard seam where the two patterns meet.
  const rise=sat(inner+group*inner*(1-inner)*(1.3*tilt-.84*c.part))
  const lay=lerp(sweep,.965-.06*y,rise)
  const weave=c.secondary*(1-.47*inner)*(1-.4*outer)
  const drift=.23*weave+group*(.39*tilt+.14*wave+.24*c.part*rise)+scatter*noise()*(stray?2.85:1.12+.39*inner)
  const heading=lay+drift+(.64-.33*inner)*brush+look.browDirection*PI/180
  const bend=.037*(1-y)+look.browCurl*.007+.12*weave+
    (.13*wave-.025)*counter+scatter*noise()*(1.07+.11*inner)
  const hook=scatter*noise()*(stray?3.4:1.39)
  const ripple=scatter*noise()*(stray?1.16:.48)
  const v=1+scatter*(.67*reach+1.45*noise())
  // A border of fine, short regrowth softens the follicle envelope.
  // Stagger its reach without thinning the entire contour uniformly.
  const fringe=smooth(.41,1.13,abs(y))*(.31+.69*smooth(-.36,.36,reach))
  const natural=look.browLengthMm*edit.length*(1-.28*outer-.15*inner-.09*abs(weave))*(1-.68*fringe)*
    (stray ? .66 : c.twin ? .71 : 1)*v
  const length=look.browLengthMm===0 ? 0 : edit.guideLengthMm??natural
  const diameter=look.browDiameterMm*edit.diameter*(1+.82*a.gauge)*(1+.17*a.fan*outer)*
    (1-.21*edge-.19*outer)*(1-.62*fringe)*(stray ? .64 : 1)*Math.max(.25,1+variation*(2.15*noise()+.42*reach))
  // Give saved low-lift grooms headroom. Ease out at high settings.
  // The lower layer bends back earlier, the upper layer carries more of
  // its lift to the tip. Short strays stand above their immediate neighbors.
  const amount=look.browLift*.01
  const u=lerp(amount,Math.sqrt(amount),.24)
  const layer=counter-.5+.4*inner-.44*abs(weave)+group*(.43*wave+.54*reach)
  const elevation=(.05+1.42*u*(2-u))*(1+.17*layer-.11*inner-.13*outer-.25*fringe+scatter*1.24*noise())
  const lift=elevation*(c.twin ? .73 : 1)+edit.elevation+(stray ? .18 : 0)
  const settle=.104+.085*layer+.54*scatter*noise()
  const shade=Math.exp(Math.min(1.35,variation*(4.72*noise()+.8*tilt+.38)))
  const seed=r(),warmth=scatter*1.65*noise(),ash=scatter*1.6*r()**5
  const alpha=(.99-.17*style.soft)*(stray ? .66 : 1)*(1-.3*fringe)*(1-scatter*.53*r())
  return {heading,bend,ripple,hook,length:Math.min(24,length)*.001,diameter:diameter*.001,shade,
    lift:Math.max(.025,Math.min(1.5,lift)),settle,seed,warmth,ash,gray:edit.gray,dye:edit.dye,alpha}
}

// Walk the neutral skin in equal-length steps. Sample the surface below
// the shaft as well as the follicle so a curved temple doesn't leave tips
// floating. Only signed distance above skin travels along the moving normal.
function trace(c,shape,edit,anchor,normal,probe,knots){
  const {root,side}=c
  const n=new T.Vector3(),x=new T.Vector3(),y=new T.Vector3(),point=new T.Vector3()
  const d=new T.Vector3(),edge=new T.Vector3()
  const step=shape.length/segments
  let binding=root,height=0,free
  knots.push({binding,height})
  for(let i=1;i<=segments;i++){
    interpolate(n,normal,binding).normalize()
    x.set(n.z,0,-n.x).normalize()
    y.crossVectors(n,x)
    const t=(i-.5)/segments
    let angle=shape.heading+shape.bend*(1-2*t)+shape.ripple*cos(2*PI*t)+shape.hook*smooth(.48,1,t)
    const direction=edit.guideDirection?.(t)??edit.direction
    if(direction){
      d.fromArray(direction)
      const u=side*d.dot(x),v=d.dot(y)
      if(Math.hypot(u,v)>1e-7){
        const delta=Math.atan2(v,u)-angle
        angle+=edit.weight*Math.atan2(sin(delta),cos(delta))
      }
    }
    if(edit.clump){
      // Converge toward the brush path, then follow its tangent. Only
      // steer in the skin plane, conserving segment length and clearance.
      const offset=(1.8-1.6*t)/shape.length
      d.fromArray(edit.clumpOffset).multiplyScalar(offset)
      const u=side*d.dot(x),v=d.dot(y)
      let target=angle
      if(edit.clumpDirection){
        d.fromArray(edit.clumpDirection)
        const dx=side*d.dot(x),dy=d.dot(y)
        if(Math.hypot(dx,dy)>1e-7)target=Math.atan2(dy,dx)
      }
      // Discard the component parallel to the stroke. A short strand
      // beyond a stroke endpoint must not reverse toward its own root.
      const turn=target-angle
      angle+=edit.clump*(Math.atan2(sin(turn),cos(turn))+Math.atan(v*cos(target)-u*sin(target)))
    }
    // Distribute lift over the shaft. A steep first step foreshortens
    // into a hook when viewed along the arch from the temple.
    const elevation=shape.lift*lerp(.425,shape.settle,smooth(.24,.96,t))
    const travel=step*cos(elevation)
    height+=step*sin(elevation)
    interpolate(point,anchor,binding)
    d.copy(x).multiplyScalar(side*cos(angle)*travel).addScaledVector(y,sin(angle)*travel)
    const next=!free&&probe(point.x+d.x,point.y+d.y)
    // A long comb stroke can continue past the forehead patch. Extend
    // those free ends from the last moving tangent instead of snapping to
    // the opposite side or to an unrelated surface.
    if(!next||interpolate(x,anchor,next).distanceTo(point)>1.7*step){
      free??=new T.Vector3()
      free.add(d)
      edge.fromArray(anchor,binding.k).sub(x.fromArray(anchor,binding.j)).projectOnPlane(n).normalize()
      knots.push({binding,height,along:free.dot(edge),across:free.dot(y.crossVectors(n,edge))})
    }else{
      binding=next
      knots.push({binding,height})
    }
  }
}

function plant(style,look,anchor,normal,probe){
  const paint=createGroomSampler(look,'brows')
  const scales=strandLengths(look,'brow')?.scales
  const roots=[],shavedRoots=[],knots=[],hairs=[],shaved=[],sites=[]
  const density=sat(style.density*.01)
  if(density)for(const c of browFollicles(style,anchor,probe,paint)){
    const {root,position,t,y,side,rank,coverage}=c
    const photo=samplePhoto(look,'brow',side,t,y,root.id,anchor,root)
    if(photo?.label)root.photo=photo.label
    const edit=paint(position,root.id,photo&&{density:photo.density,
      direction:[side*photo.dx,photo.dy,photo.dz??0],weight:photo.confidence})
    if(edit.guide||rank<density*coverage*Math.max(1,edit.density)*.5)sites.push(position)
    if(!edit.density||!edit.guide&&rank>=density*coverage*edit.density*.5)continue
    if(edit.guide)root.guide=true
    const hair=shape(style,look,c,edit)
    if(scales)hair.length=Math.min(.024,hair.length*(scales.get(root.id)??1))
    root.diameter=hair.diameter*1000 // Contact and export use millimetres.
    if(hair.length<=0){
      shavedRoots.push(root)
      shaved.push(hair)
      continue
    }
    roots.push(root)
    hairs.push(hair)
    trace(c,hair,edit,anchor,normal,probe,knots)
  }
  const fibers={layer:'brows',segments,verticesPerStrand:2*stations,roots,shavedRoots,
    shaved:!roots.length&&!!shavedRoots.length,shavedColors:new Float32Array(3*shaved.length),
    colors:new Float32Array(3*roots.length),points:new Float32Array(3*knots.length),widths:new Float32Array(knots.length)}
  return {fibers,hairs,shaved,sites,contacts:roots.concat(shavedRoots),knots,taper:look.browTaper*.01}
}

function pigment(mesh,dots,look,{fibers,hairs,shaved,taper}){
  const color=mesh.geometry.attributes.color,c=new T.Color()
  const {attenuation}=dots.geometry.attributes
  function tint({seed,gray,shade,warmth,ash,dye},t){
    fiberColor(look,'brow',seed,t,c,gray)
    // Warm and cooler neighbors around the chosen pigment. Occasional
    // desaturated tips retain their base tone, separate from white hairs.
    const natural=1-.01*(look.browDye??0)
    const red=warmth*natural*(c.r-c.b),fade=ash*natural*(.76+.24*t)
    const light=.41*c.r+.81*c.g+.18*c.b
    c.r=lerp(c.r+red,light,fade)
    c.g=lerp(c.g-.32*red,light,fade)
    c.b=lerp(c.b-.6*red,light,fade)
    c.setRGB(sat(c.r*shade),sat(c.g*shade),sat(c.b*shade))
    return applyGroomDye(c,dye,t)
  }
  shaved.forEach((hair,i)=>{
    tint(hair,0).toArray(fibers.shavedColors,i*3)
    tintFollicle(attenuation,hairs.length+i,c,fibers.shavedRoots[i].diameter,true)
  })
  hairs.forEach((hair,i)=>{
    for(let k=0;k<=segments;k++){
      const v=2*(stations*i+k)
      const t=k/segments
      const alpha=hair.alpha*(.35+.65*smooth(0,.21,t))*(1-.28*taper*smooth(.65,1,t))
      tint(hair,t)
      if(k===0){
        c.toArray(fibers.colors,i*3)
        tintFollicle(attenuation,i,c,fibers.roots[i].diameter,false)
      }
      color.setXYZW(v,c.r,c.g,c.b,alpha).setXYZW(v+1,c.r,c.g,c.b,alpha)
    }
  })
  color.needsUpdate=attenuation.needsUpdate=true
}

export function fittedBrows({anchor,triangles},parent,follower,probe){
  const patch=[]
  for(let i=0;i<triangles.length;i+=3){
    const a=triangles[i],b=triangles[i+1],c=triangles[i+2]
    if(Math.max(a,b,c)>=24049||anchor[3*a+1]<1.59||anchor[3*a+1]>1.68||anchor[3*a+2]<.03)continue
    patch.push(a,b,c)
  }
  const offsets=Uint32Array.from(new Set(patch),i=>3*i)
  const rest=patchNormals(anchor,patch,offsets,new Float32Array(Math.min(24049*3,anchor.length)))
  const moving=rest.slice(),local=new T.Matrix4(),coords=new Float64Array(rest.length)
  const p=new T.Vector3(),n=p.clone(),delta=p.clone(),across=p.clone()
  const mesh=new T.Mesh(new T.BufferGeometry(),null)
  mesh.name='Fitted brow fibers'
  parent.add(mesh)
  const dots=follicleMesh(parent,'Brow')
  let previous,tint,model,gpu
  for(const obj of [mesh,dots]){
    obj.raycast=function(ray,hits){
      gpu?.sync()
      T.Mesh.prototype.raycast.call(this,ray,hits)
    }
  }
  function widthAt(model,i,scale=1){
    const k=i%stations
    return scale*model.hairs[(i-k)/stations].diameter*(1-model.taper*smooth(.53,1,k/segments))
  }

  function pose(head,positions){
    if(!model.contacts.length)return
    const src=positions??head?.anchor??anchor,scale=head?.scale??1
    if(positions)local.copy(follower).invert()
    else local.identity()
    // The player reuses its vertex buffers. Compare the actual patch in
    // portrait space so a blink or material edit need not redraw the groom.
    let changed=model.scale!==scale
    for(const i of offsets){
      p.fromArray(src,i).applyMatrix4(local)
      if(!Number.isFinite(p.x+p.y+p.z))p.fromArray(anchor,i)
      if(p.x!==coords[i]||p.y!==coords[i+1]||p.z!==coords[i+2]){
        p.toArray(coords,i)
        changed=true
      }
    }
    if(!changed)return
    model.scale=scale
    if(model.hairs.length)patchNormals(coords,patch,offsets,moving)
    if(gpu)gpu.update(scale)
    else poseCPU()
  }

  function poseCPU(){
    const {fibers:{points,widths},knots,hairs,contacts,scale}=model
    const {position,normal}=mesh.geometry.attributes
    // A cut still has a follicle. Follow its exact welded triangle even
    // when the entire brow is shaved and there are no curves to pose.
    const quad=dots.geometry.attributes.position
    for(let i=0;i<contacts.length;i++){
      const root=contacts[i]
      p.fromArray(coords,root.j)
      delta.fromArray(coords,root.k).sub(p).normalize()
      across.fromArray(coords,root.l).sub(p).projectOnPlane(delta).normalize()
      interpolate(p,coords,root)
      poseFollicle(quad,i,p,delta,across,.00085*scale)
    }
    quad.needsUpdate=true
    if(!hairs.length)return
    for(let i=0;i<knots.length;i++){
      const {binding,height,along}=knots[i]
      interpolate(n,moving,binding)
      if(n.lengthSq()<1e-12)interpolate(n,rest,binding)
      n.normalize()
      interpolate(p,coords,binding).addScaledVector(n,height*scale)
      if(along!==undefined){
        delta.fromArray(coords,binding.k).sub(across.fromArray(coords,binding.j)).projectOnPlane(n).normalize()
        p.addScaledVector(delta,along*scale).addScaledVector(across.crossVectors(n,delta),knots[i].across*scale)
      }
      p.toArray(points,3*i)
      normal.setXYZ(i*2,n.x,n.y,n.z).setXYZ(i*2+1,n.x,n.y,n.z)
      widths[i]=widthAt(model,i,scale)
    }
    for(let i=0;i<knots.length;i++){
      const k=i%stations,v=i*2
      n.fromBufferAttribute(normal,v)
      p.fromArray(points,3*i)
      delta.fromArray(points,3*(k===segments?i:i+1)).sub(across.fromArray(points,3*(k?i-1:i)))
      across.crossVectors(n,delta).setLength(widths[i]*.5)
      position.setXYZ(v,p.x-across.x,p.y-across.y,p.z-across.z)
      position.setXYZ(v+1,p.x+across.x,p.y+across.y,p.z+across.z)
    }
    normal.needsUpdate=position.needsUpdate=true
    if(!gpu)mesh.geometry.computeBoundingSphere()
    updateFiberFrame(mesh)
  }

  function update(style,head,positions){
    const s=fidelitySettings(style.fidelity),look={...style.fidelity,...s}
    const key=JSON.stringify([style.key,s.fiberSeed,s.browLengthMm,s.browDiameterMm,s.browLift,s.browDirection,
      s.browTaper,s.browVariation,s.browCurl,look.faceGroomPhoto?.brow,look.faceGroomPhoto?.locks,
      strandLengths(look,'brow')?.revision,
      look.faceGroom?.filter(c=>c.region==='brows')??[]])
    const color=[look.browColor,s.browMelanin,s.browRedness,s.browGray,s.browGrayBrightness,s.browDyeColor,s.browDye].join('/')
    lightFibers(mesh,look,'brow')
    if(previous!==key){
      model=plant(style,look,anchor,rest,probe)
      groomSites(mesh,'brows',model.sites)
      const count=model.hairs.length
      if(gpu||mesh.geometry.attributes.position?.count!==count*2*stations){
        mesh.geometry.dispose()
        mesh.geometry=ribbonGeometry(count,segments)
      }
      if(gpu||dots.geometry.attributes.position?.count!==model.contacts.length*4){
        dots.geometry.dispose()
        dots.geometry=ribbonGeometry(model.contacts.length,1,true)
      }
      mesh.userData.faceFibers=model.fibers
      mesh.visible=count>0||model.fibers.shaved
      const lighting=fiberState(mesh)
      gpu=lighting.pose=gpuBrowPose({mesh,dots,model,segments,offsets,coords,moving,rest,widthAt,interpolate},lighting,poseCPU)
      for(const obj of [mesh,dots]){
        if(!!obj.material.defines.FIBER_POSE===!!gpu)continue
        // Distinct program from the root-frame shader used by facial hair.
        if(gpu)obj.material.defines.FIBER_POSE=2
        else delete obj.material.defines.FIBER_POSE
        obj.material.needsUpdate=true
      }
      previous=key
      tint=null
    }
    if(tint!==color){
      pigment(mesh,dots,look,model)
      tint=color
    }
    showFollicles(dots,look,'brow',model.fibers)
    pose(head,positions)
  }
  function dispose(){
    for(const obj of [mesh,dots]){
      obj.removeFromParent()
      obj.geometry.dispose()
      obj.material.dispose()
    }
  }
  return {pose,update,dispose}
}

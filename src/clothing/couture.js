import {Color,Vector3,Quaternion,BufferAttribute,BufferGeometry,Group,Mesh} from 'three'
import {normals} from '../math/mesh.js'
import {waistHeight} from './pattern-fit.js'
import {surfaceClearance} from './surface-clearance.js'
import {clothSheet} from './cloth-sheet.js'
import {cutCouture} from './couture-cut.js'
import {bodyColliders} from './cloth-contact.js'
import {createGarmentMaterial,updateGarmentMaterial} from './shader.js'

const vector=(p,i)=>new Vector3().fromArray(p,i*3)
function smooth(x){x=Math.max(0,Math.min(1,x));return x*x*(3-2*x)}

// A drag on a stationary figure repeatedly starts from the same posed
// sewing guides. Cache those inputs only. Both the live simulation and
// contact run every tick. Animation and pressure can edit buffers in place.
function poseCache(positions){
  const data=new Float32Array(positions.length)
  const fields=['positions','normals','joints','rotations']
  const last={}
  let force,width
  function restore(frame,load,half){
    if(force!==load||width!==half)return false
    for(const key of fields){
      const a=frame[key],b=last[key]
      if(a.length!==b.length)return false
      for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false
    }
    positions.set(data)
    return true
  }
  function store(frame,load,half){
    for(const key of fields){
      const a=frame[key]
      if(last[key]?.length===a.length)last[key].set(a)
      else last[key]=a.slice()
    }
    force=load;width=half
    data.set(positions)
  }
  return {restore,store}
}

// Joint deltas, never the baked pose itself. This keeps the cut independent
// of the first frame a section worker sees, including a scrub into a turn.
export function createCouture(body,item,identity,refresh){
  const group=new Group(),index=name=>body.jointNames.indexOf(name)
  let dye,mesh,cut,positions,rest,signature,anchors,drag,cloth,clearance
  const pins=new Map(),sheets=[]
  let targets
  function dispose(){
    if(!mesh)return
    mesh.removeFromParent();mesh.geometry.dispose()
    for(const m of mesh.material)m.dispose()
    pins.clear();drag=null
  }
  function build(ref){
    dispose()
    rest=ref.restPositions
    const ids={head:'head',chest:'spine_05',belt:'spine_03',hip:'pelvis',left:'thigh_l',right:'thigh_r'}
    anchors={}
    for(const [key,name] of Object.entries(ids)){
      const j=index(name)
      anchors[key]={j,base:vector(ref.restJoints,j),inv:new Quaternion().fromArray(ref.restRotations,4*j).invert(),p:new Vector3(),q:new Quaternion()}
    }
    cut=cutCouture(body,ref,item)
    clearance=surfaceClearance(cut.bindings.length)
    if(item.type==='suntunic'){
      const indices=[]
      for(const g of cut.groups)if(['gore','cascade','pleat','facing','belt','bodice','jersey','shorts'].includes(g.name)){
        for(let k=g.start;k<g.start+g.count;k++)indices.push(cut.indices[k])
      }
      cloth={indices:new Uint32Array(indices),outward:true}
    }
    // Solve underlayers before any wrap that rests on them.
    const ordered=cut.sheets.slice().sort((a,b)=>Number(!!a.wrap)-Number(!!b.wrap))
    sheets.splice(0,sheets.length,...ordered.map(s=>clothSheet(cut,s)))
    const g=new BufferGeometry()
    positions=new Float32Array(cut.positions.length)
    if(cloth)cloth.positions=positions
    targets=poseCache(positions)
    g.setAttribute('position',new BufferAttribute(positions,3))
    g.setAttribute('normal',new BufferAttribute(new Float32Array(positions.length),3))
    g.setAttribute('occlusion',new BufferAttribute(cut.occlusion,1))
    g.setAttribute('uv',new BufferAttribute(cut.uv,2))
    g.setIndex(new BufferAttribute(cut.indices,1))
    const materials=cut.groups.map(({name,start,count},i)=>{
      g.addGroup(start,count,i)
      return createGarmentMaterial(item.regions[name].material,{region:name,type:item.type,refresh})
    })
    const shawl=cut.sheets.find(s=>s.region==='scarf')
    if(shawl)dye=shawlDye(g,materials,shawl)
    mesh=new Mesh(g,materials)
    mesh.name=item.name
    mesh.castShadow=mesh.receiveShadow=true
    mesh.frustumCulled=false
    mesh.renderOrder=4
    group.add(mesh)
  }
  function update(frame,next,dt,diagnostic,layers=[]){
    item=next
    const ref=identity(),sig=JSON.stringify([item.regions.whole.fit,item.regions.veil?.fit])
    if(!mesh||signature!==sig||ref.restPositions!==rest){signature=sig;build(ref)}
    for(const m of mesh.material)updateGarmentMaterial(m,item.regions[m.name].material,{type:item.type,region:m.name,diagnostic})
    dye?.(item.regions)
    const skin=frame.positions,norm=frame.normals
    const {head,chest,belt,hip,left,right}=anchors
    for(const a of Object.values(anchors)){
      a.p.fromArray(frame.joints,3*a.j)
      a.q.fromArray(frame.rotations,4*a.j).multiply(a.inv)
    }
    const arms={}
    for(const s of ['l','r']){
      const start=vector(frame.joints,index('lowerarm_'+s)),end=vector(frame.joints,index('hand_'+s))
      const axis=end.clone().sub(start).normalize(),front=new Vector3(0,0,1).applyQuaternion(chest.q)
      const side=axis.clone().cross(front).normalize()
      front.crossVectors(side,axis)
      arms['arm_'+s]={start,end,front,side}
    }
    const p=new Vector3(),a=new Vector3(),d=new Vector3(),temp=new Vector3()
    const transform=(out,j)=>out.copy(p).sub(j.base).applyQuaternion(j.q).add(j.p)
    const lift={}
    if(cut.sheets.some(s=>s.wrap))for(const side of ['l','r']){
      const shoulder=vector(frame.joints,index('upperarm_'+side))
      const elbow=vector(frame.joints,index('lowerarm_'+side))
      const inv=chest.q.clone().invert()
      const axis=elbow.clone().sub(shoulder).normalize().applyQuaternion(inv)
      const pivot=shoulder.clone().sub(chest.p).applyQuaternion(inv)
      const extent=elbow.distanceTo(shoulder)
      const normal=new Vector3(0,1,0).addScaledVector(axis,-axis.y).normalize()
      const acrossArm=new Vector3().crossVectors(axis,normal)
      let radius=0
      const load=smooth((axis.y+.85)/.85)
      if(load>0){
        const {x:sx,y:sy,z:sz}=shoulder,{x:qx,y:qy,z:qz,w:qw}=inv,{x:ex,y:ey,z:ez}=axis,{x:nx,y:ny,z:nz}=normal
        const lo=extent*.2,hi=extent*.6,width=extent*.4,outside=.53*extent*extent
        for(let i=0;i<skin.length;i+=3){
          const vx=skin[i]-sx,vy=skin[i+1]-sy,vz=skin[i+2]-sz
          if(vx*vx+vy*vy+vz*vz>outside)continue
          const tx=2*(qy*vz-qz*vy),ty=2*(qz*vx-qx*vz),tz=2*(qx*vy-qy*vx)
          const x=vx+qw*tx+qy*tz-qz*ty,y=vy+qw*ty+qz*tx-qx*tz,z=vz+qw*tz+qx*ty-qy*tx
          const along=x*ex+y*ey+z*ez
          if(along<lo||along>hi)continue
          const px=x+ex*-along,py=y+ey*-along,pz=z+ez*-along
          if(Math.sqrt(px*px+py*py+pz*pz)<width)radius=Math.max(radius,px*nx+py*ny+pz*nz)
        }
      }
      lift[side]={axis,pivot,radius,load,extent,normal,acrossArm}
    }
    const scale=(head.base.y-hip.base.y)/.59
    const tree=bodyColliders(body,frame)[0].tree
    // Follow only the measured, reversible response of the worn waist
    // band. No correction when contact or tissue dynamics are disabled.
    const load=frame.garmentPressure?.find(g=>g.id===item.id&&g.side==='waist')?.peak||0
    const half=(item.regions.belt?.contact.width||0)*.0005
    const center=load?waistHeight(ref,rest)+half:0
    const reuse=targets.restore(frame,load,half)
    if(!reuse)for(let i=0,k=0;i<cut.bindings.length;i++,k+=3){
      const mode=cut.bindings[i]
      if(Array.isArray(mode)){
        const [u,v,t,allowance]=mode
        for(let j=0;j<3;j++){
          const x=3*u+j,y=3*v+j
          positions[k+j]=(skin[x]+allowance*norm[x])*(1-t)+(skin[y]+allowance*norm[y])*t
        }
        continue
      }
      p.fromArray(cut.positions,k)
      const {x,y,z}=p
      if(arms[mode]){
        const {start,end,front,side}=arms[mode]
        a.lerpVectors(start,end,y/220*.985+.035).addScaledVector(front,z*.001).addScaledVector(side,x*.001)
      }else{
        const pivot=y>1420?head:y>1130?chest:y>995?belt:hip
        const h=pivot===head?1525:pivot===chest?1281:pivot===belt?1071:935
        p.multiplyScalar(scale*.001)
        p.y+=(pivot.base.y-h*.001*scale)
        if(mode==='head')transform(a,head)
        if(mode==='mantle'){
          // Shoulder course rides over the arm as it opens into a T.
          const shoulder=smooth((Math.abs(x)-95)/126)*smooth((145-Math.abs(z+20))/123)
          const blend=smooth((1494-y)/162)
          const headOffset=head.base.y-1.525*scale,chestOffset=chest.base.y-1.281*scale
          p.y=y*.001*scale+headOffset+(chestOffset-headOffset)*blend
          const reach=lift[x>0?'l':'r'].load*shoulder
          p.y+=scale*.064*reach*smooth((1510-y)/204)
          p.x+=Math.sign(x)*scale*.044*reach*smooth((1440-y)/217)
          transform(a,head).lerp(transform(d,chest),blend)
        }
        if(load&&(mode==='torso'||mode==='flared')){
          const amount=load*smooth((half+.041-Math.abs(p.y-center))/.048)
          const r=Math.max(.001,Math.hypot(p.x,p.z-belt.base.z))
          p.x-=amount*p.x/r
          p.z-=amount*(p.z-belt.base.z)/r
        }
        if(mode==='torso')transform(a,belt).lerp(transform(d,chest),smooth((y-1100)/190))
        if(mode==='flared'){
          transform(a,belt).lerp(transform(d,hip),smooth((1080-y)/150))
          const w=smooth((975-y)/220)
          const side=smooth((x+95)/190)
          transform(d,right).lerp(transform(temp,left),side)
          a.lerp(d,w*.49)
        }
        if(mode==='train')transform(a,chest).lerp(transform(d,hip),smooth((1370-y)/490))
      }
      a.toArray(positions,k)
    }
    if(!reuse)targets.store(frame,load,half)
    if(cloth)cloth.thickness=item.regions.whole.physical.thickness*.001
    for(const solve of sheets)solve(positions,item.regions.whole.physical,dt,tree,scale,chest,{layers,drag,pins})
    // A lifted arm supports the wrap vertically. Avoid projecting
    // trapped folds onto the underside of a horizontal arm.
    if(lift.l&&(lift.l.load||lift.r.load)){
      const inv=chest.q.clone().invert()
      const correction=new Vector3()
      for(const sheet of cut.sheets)if(sheet.wrap)for(let k=3*sheet.start;k<3*sheet.end;k+=3){
        p.fromArray(positions,k).sub(chest.p).applyQuaternion(inv)
        const {axis,pivot,radius,load,extent,normal,acrossArm}=lift[p.x>0?'l':'r']
        if(!radius||!load||!sheet.wrap.mobility(cut.positions[k+1],0))continue
        d.copy(p).sub(pivot)
        const along=d.dot(axis),depth=d.dot(acrossArm),h=d.dot(normal)
        const span=radius+.017*scale
        // A smooth support envelope in the arm frame. Allow the loose
        // fabric to slide toward the elbow as it rides up. Pure vertical
        // projection would squash neighbouring layers onto the same arc.
        const r2=(depth/span)**2
        const gap=span*(1.16-.48*r2-.11*r2*r2)-h
        const weight=load*smooth((along+.6*radius)/radius)*smooth((extent+radius-along)/radius)
        const rise=weight*.46*(gap+Math.hypot(gap,.013))
        correction.copy(normal).addScaledVector(axis,.45).multiplyScalar(rise).applyQuaternion(chest.q)
        positions[k]+=correction.x;positions[k+1]+=correction.y;positions[k+2]+=correction.z
      }
    }
    for(const [i,t] of pins)offset(i,t)
    if(drag)offset(drag.i,drag.t)
    function offset(i,t){
      if(sheets.some(s=>s.owns?.(i)))return
      a.fromArray(positions,i*3);d.fromArray(t).sub(a).clampLength(0,.105)
      for(let k=0;k<positions.length;k+=3){
        p.fromArray(positions,k)
        p.addScaledVector(d,smooth(1-p.distanceTo(a)/.125)).toArray(positions,k)
      }
    }
    // The same triangle collider used by tailored garments, after pressure,
    // joint loading and tissue motion. Leave clearance for the jersey layer.
    clearance.begin(tree)
    let cord=0
    for(let i=0,k=0;i<cut.bindings.length;i++,k+=3){
      const mode=cut.bindings[i]
      if(Array.isArray(mode))continue
      // Lift a whole section of piping together. Projecting individual
      // vertices can squash both sides into a single reflective sliver.
      const ring=cut.cords[cord]
      if(ring?.first===i){
        const {sides,radius}=ring
        a.set(0,0,0)
        for(let j=0;j<sides;j++)a.add(p.fromArray(positions,k+3*j))
        a.multiplyScalar(1/sides)
        if(tree.closest(a.x,a.y,a.z,.032,null)){
          const gap=(mode==='flared'?.00545:.0035)+scale*radius
          const delta=gap-tree.dx*tree.nx-tree.dy*tree.ny-tree.dz*tree.nz
          if(delta>0){
            d.set(tree.nx,tree.ny,tree.nz).multiplyScalar(delta)
            for(let j=0;j<sides;j++)p.fromArray(positions,k+3*j).add(d).toArray(positions,k+3*j)
          }
        }
        i+=sides-1;k+=3*(sides-1);cord++
        continue
      }
      const trim=cut.regions[i]==='gold'
      const gap=mode==='torso'?(trim?.0045:.0035):
        mode==='head'||mode==='mantle'&&cut.regions[i]==='veil'?.0018:mode==='mantle'?.0055:.005
      clearance.project(tree,positions,i,gap)
    }
    mesh.geometry.attributes.position.needsUpdate=true
    const normal=mesh.geometry.attributes.normal
    normals(positions,cut.indices,normal.array)
    normal.needsUpdate=true
    mesh.geometry.computeBoundingSphere()
  }
  return {group,update,dispose,get positions(){return positions},
    pick:hit=>({index:hit.face.a,region:cut.regions[hit.face.a]}),
    get cloth(){return cloth},get active(){return sheets.some(s=>s.active?.())},
    reset(){pins.clear();drag=null;for(const solve of sheets)solve.reset?.()},
    pin(i){if(pins.delete(i))return false;pins.set(i,positions.slice(3*i,3*i+3));return true},
    pinIndices:()=>[...pins.keys()],pull(i,t){drag={i,t}},release(){drag=null},get pulling(){return !!drag}}
}


// The fabric controls tint successive areas of one sheet.
// Interpolate in linear light and leave the raised threads in their own dye.
function shawlDye(geometry,materials,sheet){
  const colors=new BufferAttribute(new Float32Array(geometry.attributes.position.array.length),3)
  const face=materials.find(m=>m.name==='veil'),mantle=materials.find(m=>m.name==='mantle')
  geometry.setAttribute('color',colors)
  const wrap=materials.find(m=>m.name==='wrap')
  face.vertexColors=mantle.vertexColors=wrap.vertexColors=true
  const a=new Color(),b=new Color(),mix=new Color(),gold=new Color(),lining=new Color()
  let lastFace,lastMantle,lastGold,lastWrap
  return regions=>{
    const u=regions.veil.material.color,v=regions.mantle.material.color,w=regions.gold.material.color,l=regions.wrap.material.color
    if(u!==lastFace||v!==lastMantle||w!==lastGold||l!==lastWrap){
      a.set(u);b.set(v);gold.set(w);lining.set(l)
      for(let i=0;i<sheet.dye.length;i++)mix.lerpColors(b,a,sheet.dye[i]).lerp(lining,sheet.underturn[i]).lerp(gold,sheet.brocade[i]).toArray(colors.array,(sheet.start+i)*3)
      for(let i=sheet.start+sheet.dye.length;i<sheet.end;i++)a.toArray(colors.array,i*3)
      colors.needsUpdate=true
      lastFace=u;lastMantle=v;lastGold=w;lastWrap=l
    }
    face.color.set(0xffffff);mantle.color.set(0xffffff);wrap.color.set(0xffffff)
  }
}

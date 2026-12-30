// Surface hinges for DNA meshes whose lesser toes have only two native
// phalanges. All bands follow vertex identity, including in a rolled pose.
import {Quaternion,Vector3} from 'three'
import {flexorSprings} from './smoothing.js'
import {smooth,clamp} from '../math/mesh.js'
import {toes,controlsFor} from './controls.js'
import {gapFactor} from './foot-shape-controls.js'
import {createNailMask} from './nails.js'
import {createToeSurfaceContact,webLimit} from './toe-contact.js'
import {createFootContact} from './foot-contact.js'
import {manualSprings} from './relax.js'
import {hasSpring} from '../dynamics/toe-spring.js'
import {motionPadInputs} from '../dynamics/plantar.js'

const rad=Math.PI/180
const bell=x=>Math.exp(-x*x)
const point=(p,k)=>new Vector3().fromArray(p,k)
const quat=(p,i)=>new Quaternion().fromArray(p,4*i).normalize()
const axis=(q,index,sign=1)=>new Vector3().setComponent(index,sign).applyQuaternion(q)
const move=(p,k,v,a)=>{
  p[k]+=a*v.x;p[k+1]+=a*v.y;p[k+2]+=a*v.z
}

function prepare(data,side,sign){
  const {anchor,jointNames,jointBase,jointRotation,offsets,jointIds,weights}=data
  const bone=name=>jointNames.indexOf(name+(sign>0?'_l':'_r'))
  const foot=bone('foot'),ball=bone('ball')
  const rays=toes.map((id,d)=>{
    const tip=bone(id+'_02'),base=bone(id+'_01')
    const inv=quat(jointRotation,tip).invert()
    return {id,d,tip,base,inv,fold:[],origin:point(jointBase,3*tip).multiplyScalar(.01),
      length:[.030,.030,.028,.024,.019][d],surface:[],walls:[[],[]],edges:[[],[]],shaft:[[],[]]}
  })
  const sole=[]
  for(let i=0,k=0;k<anchor.length;i++,k+=3){
    const x=anchor[k]*sign,y=anchor[k+1],z=anchor[k+2]
    if(x<=0||y>.111)continue
    const fore=z+.22*(x-.15)
    const arch=bell((fore-.057)/.041)*smooth(.102,.051,y)*smooth(.194,.128,x)
    const fan=clamp((x-.155)/.051,-1,1)*smooth(.028,.155,fore)*smooth(.101,.053,y)
    const plantar=smooth(.027,.008,y)
    const crease=z+.43*(x-.155)
    const ballFold=(bell((crease-.145)/.0035)-.36*bell((crease-.138)/.005))*plantar
    const instep=bell((fore-.042)/.006)*smooth(.045,.071,y)*smooth(.102,.083,y)
    sole.push({k,arch,fan,ballFold,instep})
    if(z<.086)continue
    for(const ray of rays){
      let influence=0
      for(let m=offsets[i];m<offsets[i+1];m++){
        const id=jointIds[m]
        if(id===ray.base||id===ray.tip)influence+=weights[m]
      }
      if(influence<.005)continue
      const v=point(anchor,k).sub(ray.origin).applyQuaternion(ray.inv).multiplyScalar(sign)
      const t=v.x/ray.length
      // Keep the end rigid and bend the transition band behind the nail.
      const dip=smooth(.19,.60,t)*influence
      const pad=smooth(.002,-.007,v.y)
      const flexor=pad*influence*smooth(-.18,.05,t)*smooth(.50,.30,t)
      if(flexor)ray.fold.push({k,flexor,springs:flexorSprings(data,i)})
      const crease=pad*influence*(bell(v.x/.0026)-.45*bell((v.x-.004)/.003))
      const rayWeight=smooth(-.6,.35,t)*influence
      // A turned pad can contact its neighbour behind the distal hinge.
      // Spread the reaction over the shaft so the pad keeps its width.
      const shaftWeight=smooth(-.89,-.05,t)*influence
      ray.surface.push({k,dip,crease,rayWeight,shaftWeight})
      if(influence>.55&&t>-.88){
        const side=v.z>0?0:1
        const weight=smooth(.55,.96,influence)*smooth(.0004,.005,Math.abs(v.z))
          *smooth(-.88,-.15,t)*smooth(.50,-.12,t)*(ray.d===4?0:ray.d===0?.35:.83)
        const mobility=smooth(.65,.98,influence)*smooth(-.6,-.13,t)
        ray.walls[side].push({k,weight,mobility,space:0})
      }
      if(influence>.86&&Math.abs(v.z)>.001){
        const side=v.z>0?0:1
        if(t>-.35)ray.shaft[side].push(k)
        if(t>.04)ray.edges[side].push(k)
      }
    }
  }
  return {side,sign,foot,ball,rays,sole,baseline:quat(jointRotation,foot).invert()}
}

// Independent clamps can discard a solved gap by pinning one ray while
// its neighbour still has room. A chain fits if every consecutive sum
// of signed gaps fits inside the travel interval. Permit the smallest
// symmetric extension needed, up to one extra 5 mm gather per side.
function projectTurn(offsets,gaps,cap){
  const min=-.003
  let required=0,run=0
  for(const gap of gaps){
    run=Math.max(0,run+gap)
    required=Math.max(required,run)
  }
  const extra=clamp((required-(cap-min))*.5,0,.005)
  const budget=cap-min+2*extra
  // Extreme editor values can exceed all available travel. Share the
  // shortfall instead of letting one digit escape the permitted range.
  if(required>budget)for(let i=0;i<gaps.length;i++)gaps[i]*=budget/required
  const high=Array(offsets.length).fill(cap+extra)
  for(let i=gaps.length-1;i>=0;i--)high[i]=Math.min(high[i],high[i+1]-gaps[i])
  let low=min-extra
  for(let i=0;i<offsets.length;i++){
    if(i)low=Math.max(min-extra,offsets[i-1]+gaps[i-1])
    offsets[i]=clamp(offsets[i],low,high[i])
  }
}

// Signed gap along the posed transverse axis. Opposite skin samples only
// constrain one another when their height and longitudinal positions agree.
function separation(p,leg,across,gather,turned){
  const {rays,compliance}=leg
  const edges=turned?'shaft':'edges'
  // Increase the safety margin towards the web clearance only when
  // turning two adjacent tips towards each other loads the chain.
  const turnMargin=turned?.00039*leg.convergence:0
  const gaps=[],offsets=[0,0,0,0,0]
  const {x,y,z}=across
  for(let d=0;d<4;d++){
    const a=rays[d],b=rays[d+1]
    // A fixed separation margin would undo the artist's spacing edits on
    // close-set feet. Keep the extra protection for convergent tips.
    const margin=.00046*Math.max(.5,gapFactor(leg.shape,d))
    const shell=margin+turnMargin
    let gap=-.01,nearest=-.014
    for(const i of a[edges][1])for(const j of b[edges][0]){
      const dx=p[j]-p[i],dy=p[j+1]-p[i+1],dz=p[j+2]-p[i+2]
      const along=x*dx+y*dy+z*dz
      if(along>=(gather?.01446:.01045))continue
      const offset=dx*dx+dy*dy+dz*dz-along*along
      const clearance=margin-along-110*offset
      if(offset<.005**2)gap=Math.max(gap,shell-along-110*offset)
      // Avoid a sudden tug as a curling tip passes the contact radius.
      if(gather)nearest=Math.max(nearest,clearance)
    }
    gaps.push(gap)
    if(gather){
      // Spend free space between facing pads. Fade the pull for widely
      // splayed toes or when the opposing pad moves out of reach.
      const free=clamp(-nearest,0,.005)*smooth(.014,.009,-nearest)
      offsets[d+1]=offsets[d]-free
    }
  }
  if(gather){
    // The short fifth ray curls under the ball before its tip reaches
    // the fourth. Limit that whole edge while letting the hallux travel.
    const center=.8*offsets[2]+.2*offsets[3]
    const limit=clamp(-.55*gaps[3],0,.0018)
    for(let d=0;d<5;d++)offsets[d]=clamp(offsets[d]-center,-limit,.005)*gather
  }
  // Project the chain together so separating one pair does not push
  // its neighbour through the next toe. Allow clearance already present.
  for(let pass=0;pass<7;pass++)for(let j=0;j<4;j++){
    const d=pass%2?3-j:j
    const overlap=gaps[d]+offsets[d]-offsets[d+1]
    if(overlap<=0)continue
    offsets[d]-=.5*overlap
    offsets[d+1]+=.5*overlap
  }
  if(compliance&&offsets[4]<0){
    const guard=turned?leg.shaftGuard:leg.guard
    offsets[4]+=compliance*(guard(p,across,offsets[4])-offsets[4])
  }
  const cap=.003+.002*gather
  if(turned)projectTurn(offsets,gaps,cap)
  else for(let d=0;d<5;d++)offsets[d]=clamp(offsets[d],-.003,cap)
  return offsets
}

// Fade between the two contact regions during the first half degree.
// A keyed zero retains the original gather and skin displacement.
function separate(p,leg,across,strength,gather,turn){
  const usual=turn<1&&strength?separation(p,leg,across,gather,false):null
  const turned=turn?separation(p,leg,across,gather,true):null
  for(const {d,surface} of leg.rays){
    const a=usual?usual[d]*strength*(1-turn):0
    const b=turned?turned[d]*turn:0
    if(a||b)for(const {k,rayWeight,shaftWeight} of surface)move(p,k,across,a*rayWeight+b*shaftWeight)
  }
}

// The short plantar crease can invert when lateral turning combines
// with flexion at both distal hinges. Only relax compressed one-rings,
// keeping the shaft sides, dorsal skin and rigid nail pad out of the solve.
function relaxFold(p,rest,fold,load){
  for(const {k,flexor,springs} of fold){
    let ratio=1,x=0,y=0,z=0
    for(const i of springs){
      const h=3*i
      const dx=p[h]-p[k],dy=p[h+1]-p[k+1],dz=p[h+2]-p[k+2]
      const a=rest[h]-rest[k],b=rest[h+1]-rest[k+1],c=rest[h+2]-rest[k+2]
      const length=a*a+b*b+c*c
      if(length>1e-12)ratio=Math.min(ratio,(dx*dx+dy*dy+dz*dz)/length)
      x+=dx;y+=dy;z+=dz
    }
    const weight=load*flexor*smooth(.70**2,.50**2,ratio)
    if(!weight)continue
    const w=.78*weight/springs.length
    p[k]+=x*w;p[k+1]+=y*w;p[k+2]+=z*w
  }
}

// A plumper shaft can fill a web without moving its nail or forcing
// neighboring toes apart. Reserve half of the distance for each wall.
// The transverse projection also accounts for unevenly sampled surfaces.
function fillWebs(p,rays,across,amount){
  const {x,y,z}=across
  for(let d=0;d<4;d++){
    const a=rays[d].walls[1],b=rays[d+1].walls[0]
    for(const v of a)v.space=.006
    for(const v of b)v.space=.006
    for(const v of a){
      const i=v.k
      for(const w of b){
        const j=w.k
        const dx=p[j]-p[i],dy=p[j+1]-p[i+1],dz=p[j+2]-p[i+2]
        const dist=dx*dx+dy*dy+dz*dz
        if(dist>.014**2)continue
        const span=dx*x+dy*y+dz*z
        const free=Math.max(0,span+88*(dist-span*span)-.00085)
        if(free<v.space)v.space=free
        if(free<w.space)w.space=free
      }
    }
    for(const v of a)move(p,v.k,across, .46*amount*v.weight*v.space)
    for(const v of b)move(p,v.k,across,-.46*amount*v.weight*v.space)
  }
}

export function createFootRig(data){
  const feet=[prepare(data,'left',1),prepare(data,'right',-1)]
  let nailMask,springs,contact
  function deform(out,values,{rest,ground=true,footContact,springs:allowSprings=true}={}){
    if(ground&&allowSprings&&(hasSpring(values,'left')||hasSpring(values,'right'))){
      springs??=manualSprings(data)
      out=springs(out,rest,values)
    }
    const p=out.positions
    let changed=false
    const load={left:0,right:0}
    const pads=ground?motionPadInputs(values):undefined
    for(const leg of feet){
      const {side,sign,foot,ball,rays,sole,baseline}=leg
      leg.compliance=0
      if(pads?.[side].padResponse){
        load[side]=(values[side]?.padCompression??values.padCompression??50)*.01
        changed=true
      }
      const c=controlsFor(values,side,'pose')
      const shape=controlsFor(values,side,'shape')
      leg.shape=shape
      const tips=shape&&rays.map(({id})=>shape[id+'TipHeading'])
      const turn=tips?smooth(0,.5,Math.max(...tips.map(Math.abs))):0
      const activeBend=out.springPose?.[side]
      const spring=activeBend?smooth(0,3,Math.max(0,...rays.map(({id})=>activeBend[id+'Ip']??0))):0
      if(!c&&!turn&&!spring)continue
      if(turn){
        let convergence=0
        for(let i=1;i<tips.length;i++)convergence=Math.max(convergence,tips[i-1]-tips[i])
        leg.convergence=smooth(0,36,convergence)
      }
      if(c?.toeCompliance&&data.triangles?.length){
        nailMask??=data.nailMask??createNailMask(data)
        leg.contact??=createToeSurfaceContact(data.triangles,rays,nailMask)
        leg.guard??=webLimit(rays[4])
        if(turn)leg.shaftGuard??=webLimit({surface:rays[4].surface.map(({k,shaftWeight})=>({k,rayWeight:shaftWeight}))})
        leg.compliance=c.toeCompliance*.01
      }
      const advanced=c&&(c.archFlex||c.metatarsalFan||c.plantarFolds||c.toeSideFill||
        c.toeGather||c.padCompression||rays.some(({id})=>c[id+'Dip']))
      if(!advanced){
        if(turn||spring){
          separate(p,leg,axis(quat(out.rotations,ball),2,-sign),spring,0,turn)
          // A rotated transverse axis can push a loaded tip below the
          // floor. Keep the rest of the character fixed for a tip edit.
          if(ground)for(const {surface} of rays)for(const {k} of surface)p[k+1]=Math.max(0,p[k+1])
        }
        continue
      }
      const arch=c.archFlex,fan=c.metatarsalFan,folds=c.plantarFolds*.01
      changed=true
      if(!pads?.[side].padResponse)load[side]=c.padCompression*.01
      const frame=quat(out.rotations,foot).multiply(rest?quat(rest.rotations,foot).invert():baseline)
      const up=axis(frame,1),width=axis(frame,0,sign)
      const across=axis(quat(out.rotations,ball),2,-sign)
      const archHeight=.042*Math.sin(arch*rad),fanWidth=.065*Math.sin(fan*rad)
      const bend=folds*smooth(3,42,Math.abs(c.ballFlex)+Math.abs(c.toeCurl)*.23+c.toeLift*.3)
      const shin=folds*smooth(6,35,Math.abs(c.ankleFlex)+Math.abs(arch))
      for(const {id,d,tip,surface,length} of rays){
        const angle=c[id+'Dip']??0
        if(!angle&&!folds)continue
        const q=quat(out.rotations,tip)
        const tangent=axis(q,0,sign),normal=axis(q,1,sign)
        const turn=new Quaternion().setFromAxisAngle(axis(q,2),-angle*rad)
        const root=point(out.joints,3*tip)
        let span=length
        if(angle&&rest){
          const start=point(rest.joints,3*tip),dir=axis(quat(rest.rotations,tip),0,sign)
          span=.55*length
          for(const {k,dip} of surface)if(dip>.8)span=Math.max(span,point(rest.positions,k).sub(start).dot(dir))
        }
        const pivot=root.addScaledVector(tangent,.395*span).addScaledVector(normal,-.0024)
        // On the two shortest toes a tightly closed fold has no room
        // for a second pushed-in crease on the opposing pad.
        const space=d>=3?smooth(33,12,c[id+'Ip']+c.toeCurl*.35):1
        const flex=folds*space*smooth(4,36,Math.abs(c[id+'Ip'])+Math.max(c.toeCurl,0)*.33+Math.abs(angle)*.5)
        const delta=new Vector3()
        for(const {k,dip,crease} of surface){
          if(d&&angle&&dip){
            delta.fromArray(p,k).sub(pivot).applyQuaternion(turn).add(pivot)
            p[k]+=(delta.x-p[k])*dip;p[k+1]+=(delta.y-p[k+1])*dip;p[k+2]+=(delta.z-p[k+2])*dip
          }
          if(flex&&crease)move(p,k,normal,flex*.00078*crease)
        }
      }
      for(const a of sole){
        const {k}=a
        move(p,k,up,archHeight*a.arch+.00125*bend*a.ballFold-.0011*shin*a.instep)
        move(p,k,width,fanWidth*a.fan)
      }
      const strength=smooth(0,2,Math.max(Math.abs(arch),Math.abs(fan)*4,folds*20,load[side]*20,c.toeGather,2*spring,
        ...rays.map(({id})=>Math.abs(c[id+'Dip']||0))))
      separate(p,leg,across,strength,c.toeGather*.01,turn)
      if(c.toeSideFill)fillWebs(p,rays,across,c.toeSideFill*.01)
      if(turn&&rest?.positions&&data.topology)for(const {d,id,fold} of rays){
        const squeeze=smooth(5,18,Math.min(Math.abs(tips[d]),c[id+'Ip'],c[id+'Dip']||0))
        if(squeeze)relaxFold(p,rest.positions,fold,squeeze)
      }
    }
    if(out.footPressure)delete out.footPressure
    if(out.plantarRest)delete out.plantarRest
    if(changed&&ground){
      let min=Infinity
      for(let k=1;k<p.length;k+=3)min=Math.min(min,p[k])
      if(min){
        for(let k=1;k<p.length;k+=3)p[k]-=min
        for(let k=1;k<out.joints.length;k+=3)out.joints[k]-=min
      }
      if(load.left||load.right){
        contact??=createFootContact(data)
        if(pads)out.plantarRest=contact.rest(p,pads)
        contact.apply(p,{...load,digits:pads,manual:values,previousLoad:footContact?.previousLoad})
        // Pressure belongs to this pose. The next call reuses the scratch map.
        out.footPressure=contact.pressure.slice()
      }
    }
    for(const leg of feet)if(leg.compliance)leg.contact(p,leg.compliance,ground)
    if(!ground&&footContact){
      contact??=createFootContact(data)
      // Reapply contact after the fold solve, in the same order as capture.
      // The preserved world height already includes the pressure displacement.
      const pads=motionPadInputs(values)
      if(pads)out.plantarRest=contact.rest(p,pads)
      contact.apply(p,{...footContact,...load,digits:pads})
      out.footPressure=contact.pressure.slice()
    }
    return out
  }
  return deform
}

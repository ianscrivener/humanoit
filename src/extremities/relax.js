// A fitted foot can relax on top of an existing pose. Work in the current
// joint frames so that a lifted, rolled or retargeted foot keeps its axes.
import {Matrix4,Quaternion,Vector3} from 'three'
import {clamp,normals,smooth} from '../math/mesh.js'
import {toes} from './controls.js'
import {restProfile} from './rest-profile.js'
import {localNormals} from './local-normals.js'
import {gapPatch,skinGap} from './foot-shape-distance.js'
import {springProfile,supportedCurl} from '../dynamics/toe-spring.js'

const rad=Math.PI/180
const defaults=restProfile()
const limits=[60,43,43,42,37]
const number=(v,fallback)=>Number.isFinite(v)?v:fallback
const rotation=(a,i)=>new Quaternion().fromArray(a,4*i).normalize()
const point=(a,i)=>new Vector3().fromArray(a,3*i)
const lateral=q=>new Vector3(0,0,1).applyQuaternion(q)
const local=(a,i,parent)=>rotation(a,parent).invert().multiply(rotation(a,i))

function bind(body,model,side){
  const {skin,restPositions,restJoints,restRotations}=model
  const sign=side==='left'?1:-1
  const index=name=>body.jointNames.indexOf(name+(sign>0?'_l':'_r'))
  const ball=index('ball')
  const owner=[]
  const rays=toes.map((name,d)=>{
    const base=index(name+'_01'),tip=index(name+'_02')
    const ray={name,d,base,tip,ball,sign,vertices:[],
      baseBind:local(restRotations,base,ball).invert(),tipBind:local(restRotations,tip,base).invert()}
    owner[base]=owner[tip]=ray
    return ray
  })
  // A vertex can blend two toes and the ball. Keep the total weight for
  // the floor test, so neither toe spends the same clearance twice.
  for(let i=0;i<restPositions.length/3;i++){
    let sum=0
    for(let j=skin.offsets[i];j<skin.offsets[i+1];j++){
      if(owner[skin.jointIds[j]])sum+=skin.weights[j]
    }
    if(!sum)continue
    for(let j=skin.offsets[i];j<skin.offsets[i+1];j++){
      const id=skin.jointIds[j],ray=owner[id]
      if(!ray||!skin.weights[j])continue
      let v=ray.vertices.at(-1)
      if(v?.k!==3*i){
        v={k:3*i,sum,weight:0,ip:0,dip:0}
        ray.vertices.push(v)
      }
      v.weight+=skin.weights[j]
      if(id===ray.tip)v.ip+=skin.weights[j]
    }
  }
  for(const ray of rays){
    const origin=point(restJoints,ray.tip)
    const inv=rotation(restRotations,ray.tip).invert()
    const p=new Vector3()
    let length=.001
    for(const v of ray.vertices){
      v.ip/=v.weight
      p.fromArray(restPositions,v.k).sub(origin).applyQuaternion(inv).multiplyScalar(sign)
      v.dip=p.x
      v.pad=smooth(-.001,-.006,p.y)
      if(v.weight>.8)length=Math.max(length,v.dip)
    }
    // Transition behind the cuticle. The entire nail bed follows the tip.
    for(const v of ray.vertices){
      // The stock weights turn abruptly on the underside. Blend across
      // more of the pad there so flexion doesn't invert the plantar rim.
      const fraction=v.dip/length
      // Keep the little toe's tight fold against the metatarsal still.
      const bend=ray.d===4?smooth(.001,.015,v.dip):smooth(-.008,.012,v.dip)
      v.ip+=v.pad*(bend-v.ip)
      v.dip=smooth(.19,.55+.23*v.pad,fraction)
    }
    ray.pivot=new Vector3(.395*length*sign,-.0024*sign,0)
  }
  return rays
}

// Signed flexion already consumed by the incoming local rotation.
function flex(delta){
  if(delta.w<0)return 2*Math.atan2(delta.z,-delta.w)/rad
  return -2*Math.atan2(delta.z,delta.w)/rad
}
function budget(value,used,low,high){
  return clamp(value,Math.min(0,low-used),Math.max(0,high-used))
}
function turn(rotation,origin){
  const offset=origin.clone().applyQuaternion(rotation).negate().add(origin)
  return new Matrix4().makeRotationFromQuaternion(rotation).setPosition(offset)
}

// The skin matrix of a joint, rows of 3x4, with the move by m on top of it.
function turnSkin(palette,joint,m){
  const e=m.elements,o=12*joint
  for(let c=0;c<4;c++){
    const x=palette[o+c],y=palette[o+4+c],z=palette[o+8+c]
    for(let r=0;r<3;r++)palette[o+4*r+c]=e[r]*x+e[4+r]*y+e[8+r]*z+(c===3?e[12+r]:0)
  }
}

function bend(source,out,ray,amount,profile,record,limit=1){
  const {base,tip,ball,d,name,vertices}=ray
  const spring=profile?.spring
  let curl=spring?spring.rest[d]:number(profile?.curl?.[d],defaults.curl[d])
  if(!curl)return false
  if(spring&&[base,tip].some(id=>Math.abs(source.poseEuler?.[3*id+2]??0)>1e-6))return false
  const {positions:p,rotations:r,joints:j}=source
  const a=rotation(r,base),b=rotation(r,tip)
  const start=point(j,base),middle=point(j,tip)
  const end=ray.pivot.clone().applyQuaternion(b).add(middle)
  // Release the central toes first. Angle targets use lift progress, so
  // reversing the preview or seeking a frame never accumulates rotations.
  const t=smooth([.18,.1,.04,.07,.15][d],1,amount)*limit
  if(!t)return false
  const baseUsed=flex(ray.baseBind.clone().multiply(local(r,base,ball)))
  const tipUsed=flex(ray.tipBind.clone().multiply(local(r,tip,base)))
  const floor=profile?.floor??0
  let contact=0,tipTarget
  if(spring){
    // Sample the distal pad only. A planted heel or neighbour must not
    // pin this ray. Read the lever in the current fitted pose.
    let low=Infinity,arm=0
    for(const v of vertices){
      if(v.weight<.70||v.ip<.5||v.dip<.15||p[v.k+1]>=low)continue
      low=p[v.k+1]
      arm=Math.hypot(p[v.k]-middle.x,p[v.k+2]-middle.z)
    }
    if(!Number.isFinite(low))return false
    const gap=Math.max(0,low-floor)
    contact=smooth(.003,.001,gap)
    curl=supportedCurl(spring,d,profile.load*contact,gap,clamp(arm,.006,.035),
      clamp(middle.y-low,.002,.018),-baseUsed-(profile.applied?.[name+'Mtp']??0),profile.moving)
    if(!curl)return false
    // Lift starts on the editor's loaded pose. Include only the remaining
    // travel, returning the opposed base and distal hinges as it releases.
    tipTarget=curl*(.06-.34*contact)-(profile.applied?.[name+'Dip']??0)
    curl=Math.max(0,curl-(profile.applied?.[name+'Ip']??0))
  }
  let mtp=budget(spring?(profile.applied?.[name+'Mtp']??0):curl*.18,baseUsed,-63,d?23:32)*t
  const target=budget(curl,tipUsed,-20,limits[d])
  const ip=target*t
  const existing=source.digits?.[ray.sign>0?'left':'right']?.[name+'Dip']??source.digits?.[name+'Dip']
  // On shorter outer toes the tip can reach the ball before either
  // slider reaches its own stop. Share flexion at the full target, then
  // ease toward that fixed target without overshooting on the way up.
  const combined=tipUsed+target
  const room=d===4?Math.min(26,50-combined):d===3?Math.min(34,58-combined):34
  const ratio=clamp(number(profile?.tip,defaults.tip),0,100)*.01
  const applied=profile?.applied?.[name+'Dip']??0
  const dip=d?budget(tipTarget??curl*ratio,number(existing,0)+applied,-12,room)*t:0
  if(!mtp&&!ip&&!dip)return false

  const x=new Vector3(),y=new Vector3(),z=new Vector3()
  const axis=lateral(a)
  let extension=0
  function pose(scale,write,seat=false){
    const angle=-rad*scale
    const root=new Quaternion().setFromAxisAngle(axis,angle*mtp)
    const hinge=new Quaternion().setFromAxisAngle(lateral(b),angle*ip)
    const final=new Quaternion().setFromAxisAngle(lateral(b),angle*dip)
    const m=turn(root,start),n=m.clone().multiply(turn(hinge,middle)),o=n.clone().multiply(turn(final,end))
    for(const {k,sum,weight,ip,dip} of vertices){
      x.fromArray(p,k).applyMatrix4(m)
      y.fromArray(p,k).applyMatrix4(n)
      x.lerp(y,ip)
      if(dip)x.lerp(z.fromArray(p,k).applyMatrix4(o),dip)
      if(!write){
        const limit=p[k+1]-Math.max(0,p[k+1]-floor)/sum
        if(x.y>=limit)continue
        if(!seat)return false
        // Every distal sample shares the MTP rotation after blending.
        // Its height above the base follows h + u cos(t) + v sin(t).
        // Solve the first ascending crossing for each loaded sample.
        x.sub(start)
        const h=axis.y*x.dot(axis),u=x.y-h,v=axis.z*x.x-axis.x*x.z
        if(v<=0)continue
        const goal=clamp((limit-start.y-h)/Math.hypot(u,v),-1,1)
        extension=Math.max(extension,Math.asin(goal)-Math.atan2(u,v))
      }else{
        x.sub(y.fromArray(p,k))
        out.positions[k]+=x.x*weight
        out.positions[k+1]+=x.y*weight
        out.positions[k+2]+=x.z*weight
      }
    }
    if(write){
      root.clone().multiply(a).normalize().toArray(out.rotations,4*base)
      root.multiply(hinge).multiply(b).normalize().toArray(out.rotations,4*tip)
      middle.applyMatrix4(m).toArray(out.joints,3*tip)
      // A posed frame carries scale and shear in these, which garments with
      // their own skin take along.
      if(out.skinMatrices){
        turnSkin(out.skinMatrices,base,m)
        turnSkin(out.skinMatrices,tip,n)
      }
    }
    return true
  }
  // The flexing middle joint must lift when the distal pad is on the
  // floor. Find the least base extension which seats the fitted skin.
  if(spring){
    pose(1,false,true)
    if(extension>0)mtp=budget(Math.max(-Math.min(23,ip*.86),mtp-extension/rad-.00001),baseUsed,-63,d?23:32)
  }
  // Reduce the bend itself on contact instead of clipping the skin flat.
  let scale=1
  if(!pose(1,false)){
    let lo=0,hi=1
    for(let i=0;i<9;i++){
      const mid=(lo+hi)*.5
      if(pose(mid,false))lo=mid
      else hi=mid
    }
    scale=lo
  }
  if(!scale)return false
  if(record){
    record[name+'Mtp']=-mtp*scale
    record[name+'Ip']=ip*scale
    if(d)record[name+'Dip']=dip*scale
  }
  return pose(scale,true)
}

// Opposing individual curl multipliers can fold a rising tip through a
// neighbouring toe. Test free triangles only, excluding the welded web.
// Share the travel limit across the chain so freeing one pair cannot
// push the next through a neighbouring toe. Locked toes stay fixed.
function liftClearance(rays,triangles){
  const owner=new Map(),patches=rays.map(({vertices,d})=>{
    const points=[]
    for(const {k,weight} of vertices)if(weight>=.85){
      owner.set(k/3,{d,i:points.length})
      points.push(k)
    }
    return {points,faces:[]}
  })
  for(let j=0;j<triangles.length;j+=3){
    const a=owner.get(triangles[j])
    if(!a)continue
    const b=owner.get(triangles[j+1]),c=owner.get(triangles[j+2])
    if(a.d===b?.d&&a.d===c?.d)patches[a.d].faces.push(a.i,b.i,c.i)
  }
  const fit=patches.map(({points,faces})=>gapPatch(points,faces))
  const axis=new Vector3(1,0,0)
  return (p,d)=>{
    if(!fit[d]||!fit[d+1])return true
    return skinGap(fit[d](p),fit[d+1](p),axis,0).distance>.000065
  }
}

// Own scratch buffers per fitted identity. Call with the unrelaxed pose
// each frame. Results remain valid until the next call on this evaluator.
export function createToeRelax(body,model){
  const feet={}
  return (source,side,amount,profile,record)=>{
    if(!(amount>0))return source
    const {rays,out}=feet[side]??={
      rays:bind(body,model,side),
      out:{positions:model.positions.slice(),rotations:model.rotations.slice(),joints:model.joints.slice(),
        normals:new Float32Array(model.positions.length),skinMatrices:null,localTRS:null}
    }
    function apply(cap=1){
      out.positions.set(source.positions)
      out.rotations.set(source.rotations)
      out.joints.set(source.joints)
      let changed=false
      for(const ray of rays)if(bend(source,out,ray,amount,profile,record,cap))changed=true
      return changed
    }
    if(!apply())return source
    if(profile?.spring&&profile.inspect){
      const clear=feet[side].clear??=liftClearance(rays,body.triangles)
      const affected=[]
      for(let d=0;d<4;d++)if(!clear(out.positions,d)&&clear(source.positions,d))affected.push(d)
      if(affected.length){
        let low=0,high=1
        for(let j=0;j<8;j++){
          const mid=(low+high)*.5
          apply(mid)
          if(affected.every(d=>clear(out.positions,d)))low=mid
          else high=mid
        }
        if(!apply(low))return source
      }
    }
    if(profile?.spring&&source.normals){
      const shade=feet[side].shade??=localNormals(out.positions.length/3,body.triangles,
        rays.map(ray=>ray.vertices.map(v=>({i:v.k/3}))))
      shade(out.positions,source.normals,out.normals)
    }else normals(out.positions,body.triangles,out.normals)
    return {...source,...out}
  }
}

// Manual fitting already owns fresh pose buffers and computes the final
// normals later. Bind once per rest shape and touch only weighted toe
// vertices. Keep the torso's skin palette available to downstream passes.
export function manualSprings(body){
  const bound={}
  return (out,rest,digits)=>{
    if(!rest?.rotations||!out.skin||out.localTRS)return out
    const pose={}
    for(const side of ['left','right']){
      const spring=springProfile(digits,side)
      if(!spring)continue
      if(bound[side]?.rest!==rest.positions||bound[side].skin!==out.skin){
        const model={skin:out.skin,restPositions:rest.positions,restJoints:rest.joints,restRotations:rest.rotations}
        bound[side]={rest:rest.positions,skin:out.skin,rays:bind(body,model,side)}
      }
      const load=(digits[side]?.padCompression??digits.padCompression??50)*.01
      const record=pose[side]={}
      for(const ray of bound[side].rays)bend(out,out,ray,1,{spring,load},record)
    }
    // Never annotate the reusable poser object itself.
    return {...out,springPose:pose}
  }
}

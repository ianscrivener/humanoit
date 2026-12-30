import test from 'node:test'
import assert from 'node:assert/strict'
import {Quaternion,Vector3} from 'three'
import {bindCalfLoad} from '../../src/dynamics/calf-load.js'

const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-8,x+' vs '+y)

test('toe-off through vertical keeps the signed ankle moment on both turned feet',()=>{
  const forward=new Vector3(0,0,1),lateral=new Vector3(1,0,0)
  const ankle=new Vector3(0,.14,0),knee=new Vector3(0,.54,0)
  const rest={joints:[...ankle,0,.14,.14],rotations:[0,0,0,1]}
  const body={anchor:[-.01,0,.04,.01,0,.04,0,0,.07],triangles:[0,1,2]}
  for(const side of [0,1]){
    const basis={length:.4,flexion:0,pitch:0,out:lateral.clone().multiplyScalar(side?-1:1)}
    const leg={basis,ids:{foot:0,ball:1},map:[0,1,2],layout:{},section:()=>[0,0,.075,.05]}
    const sample=bindCalfLoad(body,rest,leg,side)
    for(const yaw of [0,1.2])for(const degrees of [85,90,95]){
      const rot=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),yaw)
      const pitch=degrees*Math.PI/180
      const q=rot.clone().multiply(new Quaternion().setFromAxisAngle(lateral,pitch))
      const toe=forward.clone().applyQuaternion(q).multiplyScalar(.14).add(ankle)
      const positions=[]
      for(let j=0;j<9;j+=3)positions.push(...new Vector3().fromArray(body.anchor,j).applyQuaternion(rot))
      const frame={joints:[...ankle,...toe],positions,rotations:q.toArray()}
      const out=basis.out.clone().applyQuaternion(rot)
      const pose={space:{knee,ankle,out,pitch,flexion:0},load:1}
      const {arm,force,balance}=sample(frame,pose,null,{time:0,settings:{gravity:0},solvedLoads:true})
      // A fixed pressure triangle still acts 50 mm in front of the ankle.
      near(arm,.05)
      near(balance.ankleLoad.moment,.05*force)
      // Without pressure samples it is the actual toe that passes the pivot.
      frame.positions=positions.map((x,i)=>i%3===1?.1:x)
      near(sample(frame,pose,null,{time:0}).arm,.14*Math.cos(pitch))
    }
    for(const yaw of [0,Math.PI,1.2]){
      const turn=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),yaw)
      const toe=forward.clone().applyQuaternion(turn).multiplyScalar(.14).add(ankle)
      const out=basis.out.clone().applyQuaternion(turn)
      const pose={space:{knee,ankle,out,pitch:0,flexion:0},load:1}
      const positions=[]
      for(let j=0;j<9;j+=3)positions.push(...new Vector3().fromArray(body.anchor,j).applyQuaternion(turn))
      const frame={joints:[...ankle,...toe],positions}
      near(sample(frame,pose,null,{time:0}).arm,.05)
      let last
      // Rolling about a stationary ankle-to-ball line cannot create spin.
      for(let i=0;i<=40;i++){
        const r=(70+i)*Math.PI/180
        frame.rotations=turn.clone().multiply(new Quaternion().setFromAxisAngle(forward,r)).toArray()
        last=sample(frame,pose,null,{time:i/60,solvedLoads:true,settings:{gravity:0}},last)
        near(last.arm,.05*Math.cos(r))
        near(last.balance.ankleLoad.moment,last.arm*last.force)
        near(last.balance.kneeLoad.moment,.05*last.force)
      }
    }
  }
})

test('spin and translation about a vertical hinge agree with the world moment',()=>{
  const ankle=new Vector3(0,.12,0),knee=new Vector3(0,.52,0)
  const rest={joints:[...ankle,0,.12,.14],rotations:[0,0,0,1]}
  const leg={ids:{foot:0,ball:1},basis:{length:.4,flexion:0,pitch:0,out:new Vector3(1,0,0)},
    map:[],layout:{},section:()=>[0,0,.075,.05]}
  const sample=bindCalfLoad({anchor:[],triangles:[]},rest,leg,0)
  const pose={space:{knee,ankle,pitch:0,flexion:0,out:leg.basis.out},load:0}
  const dt=.01,r=.14,t=.03
  const up=new Vector3(0,1,0)
  const roll=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),Math.PI/2)
  function step(i,angle,last,weight=100){
    const turn=new Quaternion().setFromAxisAngle(up,angle)
    const ball=new Vector3(0,0,r).applyQuaternion(turn).add(ankle)
    const frame={joints:[...ankle,...ball],rotations:turn.multiply(roll).toArray()}
    return sample(frame,pose,null,{time:i*dt,settings:{weight,gravity:0}},last)
  }
  const a=step(0,0),b=step(1,0,a),c=step(2,t,b)
  // At rest then a single angular step. COM is halfway along the foot.
  const inertia=70*.0145*r*r*(.475**2+.5**2)
  near(c.balance.ankleLoad.moment,inertia*Math.sin(t)/(dt*dt))
  near(c.balance.kneeLoad.moment,.4*70*.0145*(r/2)*(1-Math.cos(t))/(dt*dt))
  const edited=step(3,t,c,150)
  near(edited.balance.proximal.dt,dt)
  near(edited.balance.ankleLoad.moment,-1.5*c.balance.ankleLoad.moment)
  near(step(3,2*t,c,150).balance.ankleLoad.moment,0)
  near(step(200,t,c).balance.ankleLoad.moment,0)
})

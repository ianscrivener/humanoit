import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {globe,mesh,size} from '../fixtures/dense-head.mjs'
import {wrapTarget} from '../../src/precision/solve/wrap-target.js'

// Wider, with a rounded nose and a dent the template does not have.
function person(u){
  const nose=9*Math.exp(-((u.x*u.x+u.y*u.y)/.03))*(u.z>0),dent=-5*Math.exp(-(((u.x-.6)**2+(u.y-.4)**2)/.04))*(u.z>0)
  return u.clone().multiply(size).multiplyScalar(1.03).addScaledVector(u,nose+dent)
}
// The part of the scan a head scan shows, with hair in front of one cheek.
function scan(){
  const {p,t}=globe(260,320,person),points=[...p],keep=[]
  for(let f=0;f<t.length;f+=3){
    const v=[0,1,2].map(k=>new Vector3().fromArray(p,3*t[f+k]))
    if(v.some(u=>u.y<-85||u.distanceTo(new Vector3(-60,20,45))<9))continue
    keep.push(t[f],t[f+1],t[f+2])
  }
  for(let h=0;h<40;h++){
    const s=points.length/3,x=-30+(h%8)*1.5,y=25+Math.floor(h/8)*1.5,z=88
    for(let k=0;k<12;k++)for(const [a,b] of [[.1,0],[-.05,.09],[-.05,-.09]])points.push(x+a+.25*k,y+b,z+.3*k)
    for(let k=0;k<11;k++)for(let e=0;e<3;e++){
      const a=s+3*k+e,b=s+3*k+(e+1)%3
      keep.push(a,b,a+3,b,b+3,a+3)
    }
  }
  return {p:Float32Array.from(points),t:Uint32Array.from(keep)}
}

test('strands and open borders are not skin',()=>{
  const s=scan(),target=wrapTarget(new MeshBVH(mesh(s.p,s.t))),skin=261*320+2
  const flags=target.scan.flags,strand=Array.from(flags.subarray(260*320+2),f=>f&1)
  assert.ok(strand.length&&strand.filter(Boolean).length>.9*strand.length)
  assert.ok(Array.from(flags.subarray(0,260*320+2)).filter(f=>f&1).length<.01*skin)
  assert.ok(flags.some(f=>f&2))
  const hit=new Float64Array(6)
  assert.ok(target.closest(0,0,110,20,hit))
  assert.ok(Math.abs(hit[2]-(90*1.03+9))<.1&&hit[5]>.99)
})

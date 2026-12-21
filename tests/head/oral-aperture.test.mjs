import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {oralAperture} from '../../src/portrait/oral-aperture.js'
import {lipSeam} from '../../src/lips/seam.js'
import {portableDentition} from '../../src/studio/enamel-export.js'

test('oral light follows the posed upper and lower rims independently and closes under seal',()=>{
  const centre=new T.Vector3(.004,1.49,.084)
  const mirror=i=>i+14000
  const a=new Float64Array(3*28000)
  function pose(open){
    for(const [side,path] of lipSeam.entries())for(const [j,id] of path.entries()){
      for(const dir of [-1,1]){
        const x=dir*.026*(j/(path.length-1))**(1+.36*side)
        const gap=open*(1-Math.abs(x)/.026)
        const i=dir<0&&j?mirror(id):id
        a.set([centre.x+x,centre.y+.2*x+(side?-.5:.5)*gap,centre.z-.25*Math.abs(x)],3*i)
      }
    }
  }
  const aperture=oralAperture(mirror)
  const {rim,span}=aperture
  pose(.012)
  aperture.update(a,centre,true)
  assert.ok(Math.abs(span.value-.026)<1e-8)
  for(let i=0;i<rim.length;i+=4){
    const x=.026*(2*i/(rim.length-4)-1)
    const gap=.012*(1-Math.abs(x)/.026)
    assert.ok(Math.abs(rim[i]-rim[i+1]-gap)<1e-8)
    assert.ok(Math.abs(.5*(rim[i]+rim[i+1])-.2*x)<1e-8)
    assert.ok(Math.abs(rim[i+2]+.25*Math.abs(x))<1e-8)
    assert.ok(Math.abs(rim[i+2]-rim[i+3])<1e-8)
  }
  pose(0)
  aperture.update(a,centre,true)
  for(let i=0;i<rim.length;i+=4)assert.ok(Math.abs(rim[i]-rim[i+1])<1e-8)
  aperture.update(a,centre,false)
  assert.equal(span.value,0)
  aperture.update(a.subarray(0,42),centre,true)
  assert.equal(span.value,0)
})

test('portable saliva smooths tongue microrelief and preserves pigment, arch normals and roughness limits',()=>{
  function maps(wet){
    const g=new T.BufferGeometry()
    g.setAttribute('color',new T.Float32BufferAttribute([1,1,1,.01,.01,.01],3))
    g.setAttribute('tissue',new T.Float32BufferAttribute([2,0,0,0,3,0,0,0],4))
    g.setAttribute('restPoint',new T.Float32BufferAttribute([0,0,0,0,0,0],3))
    g.userData.dental={finish:[0,wet,1],wear:1}
    const bake=portableDentition(g,{roughness:.27})
    assert.ok(g.attributes.uv.getY(0)<.912)
    assert.ok(g.attributes.uv.getY(1)>.951)
    const result=['map','normalMap','roughnessMap'].map(k=>bake.mat[k].image.data)
    bake.dispose();g.dispose()
    return result
  }
  const dry=maps(-1),wet=maps(1)
  assert.deepEqual(wet,maps(1))
  assert.deepEqual(dry[0],wet[0])
  const throat=4*512*480
  for(const i of [1,2])assert.deepEqual(dry[i].subarray(throat),wet[i].subarray(throat))
  const tongue=4*512*400
  assert.deepEqual(dry[1].subarray(0,tongue-4*512*12),wet[1].subarray(0,tongue-4*512*12))
  const relief=a=>a.subarray(tongue).reduce((sum,v,i)=>sum+(i%4<2?Math.abs(v-127.5):0),0)
  assert.ok(relief(wet[1])<.75*relief(dry[1]))
  for(let i=1;i<wet[2].length;i+=4){
    assert.ok(wet[2][i]>=33&&wet[2][i]<=140)
    assert.ok(wet[2][i]<=dry[2][i])
  }
})

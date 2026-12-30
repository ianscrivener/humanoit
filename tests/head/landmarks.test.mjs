import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,BufferAttribute} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {HEAD} from '../../src/head/archive.js'
import {fitSurface} from '../../src/precision/solve/fit.js'
import {landmarkTerms} from '../../src/precision/solve/landmarks.js'

const mark={vertex:0,direction:[3,4,0],targetMm:[3,4,200]}
const position=new Float64Array([0,1.602,.055])

test('projected landmarks ignore depth and normalize the direction',()=>{
  const rows=[],term=landmarkTerms([{...mark,scaleMm:5,weight:2}])
  const loss=term(position,rows)
  assert.ok(Math.abs(loss-50*Math.log(2))<1e-9)
  assert.ok(Math.abs(rows[0].r-5)<1e-10)
  assert.ok(Math.abs(rows[0].n.x-.6)<1e-10)
  assert.equal(rows[0].n.z,0)
  assert.equal(term(new Float64Array([0,1.602,.4]),[]),loss)
  assert.equal(landmarkTerms([])(position,[]),0)
})

test('the weighted rows agree with a finite difference and are reusable',()=>{
  const f=landmarkTerms([{...mark,weight:7}]),rows=[]
  f(position,rows)
  const eps=1e-4,p=position.slice()
  p[0]+=eps/1000
  const plus=f(p,[])
  p[0]-=2*eps/1000
  const slope=(plus-f(p,[]))/(2*eps)
  assert.ok(Math.abs(slope+2*rows[0].r*rows[0].n.x)<1e-6)
  const repeat=[]
  f(position,repeat)
  assert.deepEqual(repeat,rows)
})

test('reject invalid head indices, missing axes and invalid weights',()=>{
  for(const change of [{vertex:HEAD},{vertex:-1},{vertex:.1},{targetMm:[0,1]},
    {direction:[0,0,0]},{direction:[1,,0]},{direction:[0,Infinity,1]},
    {targetMm:[NaN,0,0]},{weight:0},{weight:-1},{scaleMm:0},{scaleMm:Infinity}])
    assert.throws(()=>landmarkTerms([{...mark,...change}]),/landmark/)
  assert.throws(()=>landmarkTerms([null]),/landmark/)
  assert.throws(()=>landmarkTerms({}),/landmark/)
})

test('a tangent landmark resolves a flat scan without changing the held-out split',()=>{
  // A synthetic plane has no closest-point gradient along X. One control
  // slides an interior patch along it. No character files are required.
  const anchor=new Float32Array(3*HEAD),indices=[]
  const cols=51,rows=61
  for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
    const i=y*cols+x
    anchor.set([(x-25)*.0024,1.6+(y-42)*.0024,.110],i*3)
    if(x&&y)indices.push(i-cols-1,i-cols,i,i-cols-1,i,i-1)
  }
  const data={anchor,triangles:new Uint32Array(indices)}
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(new Float32Array([-90,-150,55,90,-150,55,90,70,55,-90,70,55]),3))
  g.setIndex([0,1,2,0,2,3])
  const pose=h=>{
    const p=anchor.slice()
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++)
      p[(y*cols+x)*3]+=(h.values?.eyeWidth??0)*.0001*Math.sin(Math.PI*x/(cols-1))
    return p
  }
  const args={data,bvh:new MeshBVH(g),head:{preset:'neutral'},pose,
    include:key=>key==='eyeWidth',iterations:4,smooth:false}
  const baseline=fitSurface(args)
  const vertex=cols*42+25
  const result=fitSurface({...args,axisLandmarks:[{vertex,direction:[1,0,0],targetMm:[2,0,0],weight:25}]})
  assert.equal(baseline.report.changes.eyeWidth,undefined)
  assert.ok(Math.abs(pose(result.head)[vertex*3]*1000-2)<.1)
  assert.equal(result.report.samples,baseline.report.samples)
  assert.deepEqual(args.head,{preset:'neutral'})
})
